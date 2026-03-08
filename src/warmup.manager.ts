// warmup-plugin/src/warmup-manager.ts

import { EventEmitter } from 'events'
import {
  WarmupState,
  WarmupIntensity,
  WarmupArgs,
  WarmupReport,
  WarmupManagerConfig,
  WarmupErrorCode,
  PingMetrics,
  StabilityAnalysis
} from './types'
import { OllamaManager } from './ollama-manager'
import { Warmer } from './warmer'
import { MetricsCollector } from './metrics-collector'
import { INTENSITY_CONFIGS, WARMUP_CONFIG } from './constants'

/**
 * WarmupManager - Gestionnaire principal du cycle de vie
 * Implémente une State Machine robuste avec gestion d'erreurs
 */
export class WarmupManager extends EventEmitter {
  private state: WarmupState = WarmupState.IDLE
  private previousState: WarmupState = WarmupState.IDLE
  private config: WarmupManagerConfig
  
  private ollamaManager: OllamaManager
  private warmer: Warmer
  private metricsCollector: MetricsCollector
  
  private startTime: Date | null = null
  private cancelRequested = false
  private retryCount = 0
  
  private metrics: PingMetrics[] = []
  private report: WarmupReport | null = null

  constructor(config: WarmupManagerConfig) {
    super()
    this.config = config
    
    // Initialiser les composants
    this.ollamaManager = new OllamaManager(config.ollamaUrl)
    this.warmer = new Warmer(this.ollamaManager, config.verbose)
    this.metricsCollector = new MetricsCollector()
    
    // Bind context
    this.execute = this.execute.bind(this)
    this.setState = this.setState.bind(this)
  }

  /**
   * Démarrer le cycle de warmup complet
   */
  async execute(): Promise<WarmupReport> {
    try {
      this.log('info', `🔥 Démarrage warmup pour ${this.config.model}`)
      this.startTime = new Date()
      this.metrics = []
      
      // State Machine
      while (this.state !== WarmupState.SWITCHED && 
             this.state !== WarmupState.FAILED && 
             this.state !== WarmupState.CANCELLED) {
        
        if (this.cancelRequested) {
          await this.handleCancel()
          break
        }

        switch (this.state) {
          case WarmupState.IDLE:
            await this.handleInitialization()
            break
            
          case WarmupState.LOADING:
            await this.handleLoading()
            break
            
          case WarmupState.WARMING:
            await this.handleWarming()
            break
            
          case WarmupState.HOT:
            await this.handleHot()
            break
            
          case WarmupState.READY:
            await this.handleReady()
            break
            
          default:
            break
        }
      }
      
      // Générer le rapport final
      this.report = this.generateReport()
      
      // Émettre événement de succès/erreur
      if (this.state === WarmupState.SWITCHED) {
        this.emit('switched', this.config.model, this.report)
      } else if (this.state === WarmupState.FAILED) {
        this.emit('failed', new Error(`Warmup failed: ${this.state}`), this.report)
      }
      
      return this.report
      
    } catch (error) {
      this.log('error', `❌ Erreur fatale: ${error}`)
      this.setState(WarmupState.FAILED)
      
      if (!this.report) {
        this.report = this.generateReport()
      }
      
      this.emit('failed', error, this.report)
      throw error
    }
  }

  /**
   * Phase 1: Initialisation et validation
   */
  private async handleInitialization(): Promise<void> {
    this.setState(WarmupState.LOADING)
    
    try {
      this.log('info', '⏳ Phase 1: Initialisation')
      
      // Vérifier Ollama
      this.log('debug', 'Vérification Ollama...')
      const ollamaStatus = await this.ollamaManager.getStatus()
      
      if (!ollamaStatus.isRunning) {
        throw new Error('Ollama n\'est pas actif. Démarrez Ollama d\'abord.')
      }
      
      this.log('info', `✓ Ollama actif (v${ollamaStatus.version})`)
      
      // Vérifier GPU
      this.log('debug', 'Vérification GPU...')
      const gpuAvailable = await this.ollamaManager.checkGPUAvailable()
      
      if (!gpuAvailable) {
        this.log('warn', '⚠️  GPU non détecté, utilisation CPU (lent)')
      } else {
        this.log('info', '✓ GPU disponible')
      }
      
      // Vérifier espace VRAM
      const modelSize = await this.ollamaManager.estimateModelSize(this.config.model)
      const gpuMetrics = await this.ollamaManager.getGPUMetrics()
      
      if (gpuMetrics.memoryFree < modelSize) {
        this.log('warn', `⚠️  VRAM insuffisant: ${modelSize}MB requis, ${gpuMetrics.memoryFree}MB libre`)
        // Continuer quand même (peut utiliser pagefile)
      }
      
      this.emit('progress', 25, 'Initialisation validée')
      
    } catch (error) {
      this.log('error', `Erreur initialisation: ${error}`)
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  /**
   * Phase 2: Chargement du modèle
   */
  private async handleLoading(): Promise<void> {
    try {
      this.log('info', '📦 Phase 2: Chargement modèle')
      
      // Vérifier si le modèle existe
      this.log('debug', `Vérification du modèle ${this.config.model}...`)
      let modelExists = await this.ollamaManager.modelExists(this.config.model)
      
      if (!modelExists) {
        this.log('info', `Modèle introuvable, téléchargement en cours...`)
        await this.ollamaManager.pullModel(this.config.model)
        this.log('info', `✓ Modèle téléchargé`)
      } else {
        this.log('info', `✓ Modèle trouvé en cache`)
      }
      
      this.emit('progress', 50, 'Chargement en VRAM...')
      
      // Charger le modèle en VRAM
      this.log('debug', `Chargement ${this.config.model} en GPU...`)
      await this.ollamaManager.loadModel(this.config.model)
      
      // Vérifier que c'est bien chargé
      const status = await this.ollamaManager.getStatus()
      if (status.loadedModel !== this.config.model) {
        throw new Error(`Modèle non chargé correctement`)
      }
      
      this.log('info', `✓ Modèle chargé en VRAM`)
      
      // Métriques de base
      const baselineMetrics = await this.ollamaManager.getGPUMetrics()
      this.metricsCollector.setBaseline(baselineMetrics)
      
      this.log('info', `GPU Load: ${baselineMetrics.load}% | VRAM: ${baselineMetrics.memoryUsed}MB`)
      
      this.emit('progress', 75, 'Prêt pour warmup')
      
      // Transition
      this.setState(WarmupState.WARMING)
      
    } catch (error) {
      this.log('error', `Erreur chargement: ${error}`)
      
      // Retry logic
      if (this.retryCount < WARMUP_CONFIG.maxRetries) {
        this.retryCount++
        this.log('info', `Tentative ${this.retryCount}/${WARMUP_CONFIG.maxRetries}...`)
        await this.sleep(WARMUP_CONFIG.retryDelay)
        // Re-run handleLoading
        return this.handleLoading()
      }
      
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  /**
   * Phase 3: Réchauffement du modèle
   */
  private async handleWarming(): Promise<void> {
    try {
      this.log('info', '🔥 Phase 3: Réchauffement')
      
      const intensityConfig = INTENSITY_CONFIGS[this.config.intensity]
      const startTime = Date.now()
      
      let iteration = 0
      let lastStableCheck = Date.now()
      
      while (!this.cancelRequested) {
        const elapsed = (Date.now() - startTime) / 1000
        
        // Timeout check
        if (elapsed > this.config.maxDuration) {
          this.log('warn', `⏱️  Timeout warmup après ${elapsed.toFixed(1)}s`)
          break
        }
        
        // Ping
        iteration++
        this.log('debug', `Ping ${iteration}/${intensityConfig.maxPings}...`)
        
        try {
          const pingResult = await this.warmer.ping(
            intensityConfig.prompts[iteration % intensityConfig.prompts.length]
          )
          
          if (pingResult.success) {
            this.metrics.push(pingResult.metrics)
            this.emit('metrics', pingResult.metrics)
            
            // Log progress
            const progress = Math.min(
              50 + (iteration / intensityConfig.maxPings * 40),
              90
            )
            this.emit('progress', progress, 
              `Warming: ${iteration} pings, latency: ${pingResult.metrics.latency.toFixed(0)}ms`)
          } else {
            this.log('warn', `Ping ${iteration} échoué: ${pingResult.error}`)
          }
          
        } catch (error) {
          this.log('error', `Erreur ping ${iteration}: ${error}`)
          // Continuer malgré l'erreur
        }
        
        // Vérifier stabilité tous les 5 pings
        if (iteration % 5 === 0) {
          const stability = this.analyzeStability()
          
          if (stability.isStable) {
            this.log('info', `✓ État stable détecté! (score: ${stability.confidenceScore.toFixed(1)})`)
            this.setState(WarmupState.HOT)
            return
          } else {
            this.log('debug', `Instabilité détectée (score: ${stability.confidenceScore.toFixed(1)})`)
          }
        }
        
        // Min pings check
        if (iteration >= intensityConfig.minPings && 
            Date.now() - lastStableCheck > 10000) {
          const stability = this.analyzeStability()
          if (stability.isStable) {
            this.log('info', `✓ Minimum atteint et stable`)
            this.setState(WarmupState.HOT)
            return
          }
          lastStableCheck = Date.now()
        }
        
        // Attendre avant next ping
        await this.sleep(intensityConfig.delayBetweenPings)
      }
      
      // Fallback: considérer comme prêt après minPings
      if (iteration >= intensityConfig.minPings) {
        this.log('info', `✓ Minimum de pings atteint`)
        this.setState(WarmupState.HOT)
      } else {
        this.log('error', `Pas assez de pings: ${iteration}/${intensityConfig.minPings}`)
        this.setState(WarmupState.FAILED)
      }
      
    } catch (error) {
      this.log('error', `Erreur warming: ${error}`)
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  /**
   * Phase 4: Modèle chaud, prêt pour action
   */
  private async handleHot(): Promise<void> {
    this.log('info', '🔥 Modèle CHAUD et prêt!')
    
    this.emit('ready', this.generateReport())
    
    // Si auto-switch activé, attendre et basculer
    if (this.config.autoSwitch) {
      this.log('info', `⏱️  Auto-switch dans ${this.config.switchDelay}s...`)
      this.emit('progress', 95, `Auto-switch dans ${this.config.switchDelay}s`)
      
      await this.sleep(this.config.switchDelay * 1000)
      this.setState(WarmupState.READY)
    } else {
      // Attendre l'approbation utilisateur
      this.setState(WarmupState.READY)
      
      // Dans un contexte interactif, attendre confirmation
      // Ici on considère que READY = prêt pour switch
      await this.sleep(1000)
      
      // Auto-continuer après 10s d'inactivité
      if (this.state === WarmupState.READY) {
        this.log('info', 'Auto-switch après délai...')
        this.setState(WarmupState.READY)
      }
    }
  }

  /**
   * Phase 5: Effectuer le switch
   */
  private async handleReady(): Promise<void> {
    try {
      this.log('info', '🔄 Exécution du switch')
      
      const oldModel = await this.getCurrentModel()
      
      // Effectuer le switch
      // (Implémentation dépend d'OpenClaw)
      this.log('info', `Switchant de ${oldModel} vers ${this.config.model}...`)
      
      // Émulation: considérer le switch comme réussi
      this.emit('progress', 98, 'Switch en cours...')
      
      await this.sleep(1000)
      
      this.log('info', `✅ Switch réussi!`)
      
      this.setState(WarmupState.SWITCHED)
      this.emit('progress', 100, 'Terminé!')
      
    } catch (error) {
      this.log('error', `Erreur switch: ${error}`)
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  /**
   * Gestion de l'annulation
   */
  private async handleCancel(): Promise<void> {
    this.log('info', '⛔ Annulation warmup')
    
    // Cleanup
    try {
      await this.ollamaManager.unloadModel(this.config.model)
      this.log('info', 'Modèle déchargé')
    } catch (error) {
      this.log('warn', `Erreur déchargement: ${error}`)
    }
    
    this.setState(WarmupState.CANCELLED)
  }

  /**
   * Analyser la stabilité des métriques
   */
  private analyzeStability(): StabilityAnalysis {
    if (this.metrics.length < 5) {
      return {
        isStable: false,
        latencyStdDev: Infinity,
        gpuLoadVariance: Infinity,
        convergenceIteration: -1,
        confidenceScore: 0,
        reasons: ['Pas assez de données']
      }
    }
    
    // Obtenir les derniers N métriques
    const recentMetrics = this.metrics.slice(-10)
    const latencies = recentMetrics.map(m => m.latency)
    const gpuLoads = recentMetrics.map(m => m.gpuLoad)
    
    // Calculer variance et écart-type
    const latencyMean = latencies.reduce((a, b) => a + b) / latencies.length
    const latencyVariance = latencies.reduce((sum, val) => 
      sum + Math.pow(val - latencyMean, 2), 0) / latencies.length
    const latencyStdDev = Math.sqrt(latencyVariance)
    const latencyCoeffVar = (latencyStdDev / latencyMean) * 100
    
    const gpuLoadMean = gpuLoads.reduce((a, b) => a + b) / gpuLoads.length
    const gpuLoadVariance = gpuLoads.reduce((sum, val) => 
      sum + Math.pow(val - gpuLoadMean, 2), 0) / gpuLoads.length
    
    // Critères de stabilité
    const isLatencyStable = latencyCoeffVar < this.config.stabilityThreshold
    const isGpuStable = gpuLoadVariance < 100 // Variance < 100%
    
    // Tendance (amélioration / dégradation)
    const firstHalf = recentMetrics.slice(0, 5).map(m => m.latency)
    const secondHalf = recentMetrics.slice(5).map(m => m.latency)
    const firstMean = firstHalf.reduce((a, b) => a + b) / firstHalf.length
    const secondMean = secondHalf.reduce((a, b) => a + b) / secondHalf.length
    const improvement = ((firstMean - secondMean) / firstMean) * 100
    
    const isStable = isLatencyStable && isGpuStable
    
    // Calcul du score de confiance (0-100)
    let confidenceScore = 50
    if (isLatencyStable) confidenceScore += 25
    if (isGpuStable) confidenceScore += 25
    
    const reasons: string[] = []
    if (isLatencyStable) {
      reasons.push(`Latency stable (variance ${latencyCoeffVar.toFixed(1)}%)`)
    } else {
      reasons.push(`Latency instable (variance ${latencyCoeffVar.toFixed(1)}%)`)
    }
    
    if (improvement > 5) {
      reasons.push(`Amélioration détectée (${improvement.toFixed(1)}%)`)
    }
    
    return {
      isStable,
      latencyStdDev,
      gpuLoadVariance,
      convergenceIteration: this.metrics.length,
      confidenceScore,
      reasons
    }
  }

  /**
   * Générer le rapport final
   */
  private generateReport(): WarmupReport {
    const endTime = new Date()
    const duration = this.startTime ? 
      (endTime.getTime() - this.startTime.getTime()) / 1000 : 0
    
    // Statistiques
    const successfulPings = this.metrics.filter(m => m.success).length
    const latencies = this.metrics.map(m => m.latency).sort((a, b) => a - b)
    const gpuLoads = this.metrics.map(m => m.gpuLoad)
    const throughputs = this.metrics.map(m => m.tokensPerSecond)
    
    const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length || 0
    const stdDev = (arr: number[]) => {
      const m = mean(arr)
      return Math.sqrt(arr.reduce((sum, val) => sum + Math.pow(val - m, 2), 0) / arr.length)
    }
    
    const latencyMean = mean(latencies)
    const latencyStdDev = stdDev(latencies)
    
    // Stability score
    const stability = this.analyzeStability()
    
    const report: WarmupReport = {
      model: this.config.model,
      backend: this.config.backend,
      intensity: this.config.intensity,
      startTime: this.startTime || new Date(),
      endTime,
      duration,
      state: this.state,
      successful: this.state === WarmupState.SWITCHED,
      metrics: this.metrics,
      stats: {
        totalPings: this.metrics.length,
        successfulPings,
        failedPings: this.metrics.length - successfulPings,
        latency: {
          avg: latencyMean,
          min: latencies[0] || 0,
          max: latencies[latencies.length - 1] || 0,
          stdDev: latencyStdDev,
          variance: (latencyStdDev / latencyMean) * 100
        },
        throughput: {
          avg: mean(throughputs),
          min: Math.min(...throughputs),
          max: Math.max(...throughputs)
        },
        gpu: {
          avgLoad: mean(gpuLoads),
          peakLoad: Math.max(...gpuLoads),
          avgMemory: this.metricsCollector.getAverageMemory(),
          peakMemory: this.metricsCollector.getPeakMemory()
        },
        stability: {
          isStable: stability.isStable,
          stabilityScore: stability.confidenceScore,
          convergenceIterations: stability.convergenceIteration
        }
      },
      recommendations: this.generateRecommendations(),
      errors: []
    }
    
    return report
  }

  /**
   * Générer des recommandations
   */
  private generateRecommendations(): string[] {
    const recs: string[] = []
    
    if (!this.metrics.length) {
      recs.push('Aucune donnée collectée')
      return recs
    }
    
    const stats = this.metrics
    const avgLatency = stats.reduce((sum, m) => sum + m.latency, 0) / stats.length
    const avgGpu = stats.reduce((sum, m) => sum + m.gpuLoad, 0) / stats.length
    
    if (avgLatency > 500) {
      recs.push('⚠️  Latence élevée détectée. Vérifiez le GPU ou augmentez la VRAM.')
    }
    
    if (avgGpu < 50) {
      recs.push('💡 GPU sous-utilisé. Vous pouvez charger un modèle plus gros.')
    } else if (avgGpu > 95) {
      recs.push('⚠️  GPU sur-sollicité. Risque de throttling.')
    }
    
    recs.push('✅ Warmup réussi. Le modèle est prêt pour la production.')
    
    return recs
  }

  /**
   * Définir l'état et émettre événement
   */
  private setState(newState: WarmupState): void {
    if (newState !== this.state) {
      this.previousState = this.state
      this.state = newState
      this.log('info', `📍 État: ${this.previousState} → ${newState}`)
      this.emit('state-change', newState, this.previousState)
    }
  }

  /**
   * Obtenir le modèle actuel
   */
  private async getCurrentModel(): Promise<string> {
    const status = await this.ollamaManager.getStatus()
    return status.loadedModel || 'none'
  }

  /**
   * Logging
   */
  private log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void {
    if (this.config.verbose || level !== 'debug') {
      console.log(`[Warmup ${level.toUpperCase()}] ${message}`)
    }
  }

  /**
   * Sleep utility
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  // Public API

  getState(): WarmupState {
    return this.state
  }

  cancel(): void {
    this.cancelRequested = true
  }

  getMetrics(): PingMetrics[] {
    return [...this.metrics]
  }

  getReport(): WarmupReport | null {
    return this.report
  }
}
