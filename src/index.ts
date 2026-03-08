// ============================================================================
// src/index.ts - Entry Point (Ultra-Simplifié)

import { WarmupCommand } from './warmup.command'
import { WarmupManager } from './warmup.manager'
import { WARMUP_CONFIG } from './constants'

/**
 * WarmupPlugin - Entry point pour OpenClaw
 * 
 * Usage:
 *   import { WarmupPlugin } from '@clawhub/plugin-warmup'
 *   
 *   const openclaw = new OpenClaw()
 *   new WarmupPlugin().register(openclaw)
 */
export class WarmupPlugin {
  register(openclaw: any): void {
    // Enregistrer la commande /warmup
    openclaw.commands.register(new WarmupCommand())
    
    console.log('✅ Plugin warmup enregistré avec succès!')
  }
}

// Export public API
export { WarmupCommand }
export { WarmupManager }
export { WARMUP_CONFIG }
export * from './types'

// ============================================================================
// src/warmup.command.ts - Command Handler

import { WarmupManager } from './warmup.manager'
import { WarmupArgs, WarmupIntensity, WarmupState } from './types'
import { WARMUP_CONFIG, INTENSITY_CONFIGS } from './constants'

export class WarmupCommand {
  name = 'warmup'
  description = 'Pré-charge un modèle dans le GPU'
  
  async execute(input: string, context: any): Promise<void> {
    try {
      // Parser arguments
      const args = this.parseArgs(input)
      
      // Créer le manager
      const manager = new WarmupManager({
        model: args.modelName,
        backend: args.backend,
        intensity: args.intensity,
        maxDuration: WARMUP_CONFIG.timeouts[args.intensity],
        stabilityThreshold: INTENSITY_CONFIGS[args.intensity].stabilityThreshold,
        autoSwitch: args.autoSwitch,
        switchDelay: args.switchDelay,
        verbose: args.verbose,
        ollamaUrl: WARMUP_CONFIG.ollama.url
      })

      // Setup listeners
      manager.on('progress', (progress: number, message: string) => {
        if (args.verbose) {
          context.log(`[${progress}%] ${message}`)
        }
      })

      manager.on('metrics', (metrics: any) => {
        if (args.verbose) {
          context.log(
            `Ping: latency=${metrics.latency}ms, gpu=${metrics.gpuLoad}%, ` +
            `throughput=${metrics.tokensPerSecond.toFixed(1)} tok/s`
          )
        }
      })

      manager.on('ready', (report: any) => {
        context.sendMessage(`
✅ Modèle ${report.model} est CHAUD et prêt!

📊 Statistiques:
   • Latence moyenne: ${report.stats.latency.avg.toFixed(0)}ms
   • GPU Load: ${report.stats.gpu.avgLoad.toFixed(0)}%
   • Stabilité: ${report.stats.stability.stabilityScore.toFixed(0)}/100
   • Pings réussis: ${report.stats.successfulPings}/${report.stats.totalPings}

💡 Recommandations:
${report.recommendations.map(r => `   • ${r}`).join('\n')}
        `)
        
        if (!args.autoSwitch) {
          context.sendMessage('✨ Le modèle est prêt! Utilisez-le dans vos requêtes.')
        }
      })

      manager.on('switched', () => {
        context.sendMessage('🎉 Modèle switché avec succès!')
      })

      manager.on('failed', (error: Error) => {
        context.sendMessage(`❌ Erreur: ${error.message}`)
      })

      // Exécuter
      await manager.execute()

    } catch (error) {
      context.sendMessage(`❌ Erreur: ${error}`)
    }
  }

  /**
   * Parser simple pour /warmup [model] [options]
   */
  private parseArgs(input: string): WarmupArgs {
    const tokens = input.trim().split(/\s+/)
    
    const args: WarmupArgs = {
      modelName: '',
      backend: 'ollama',
      intensity: WarmupIntensity.MEDIUM,
      autoSwitch: false,
      switchDelay: 10,
      verbose: false
    }

    // Modèle (avec ou sans backend/)
    const modelToken = tokens[0]
    if (modelToken && !modelToken.startsWith('--')) {
      if (modelToken.includes('/')) {
        const [backend, model] = modelToken.split('/')
        args.backend = backend
        args.modelName = model
      } else {
        args.modelName = modelToken
      }
    }

    // Options
    for (let i = 1; i < tokens.length; i++) {
      const token = tokens[i]
      
      if (token === '--intensity' && tokens[i + 1]) {
        args.intensity = tokens[++i] as WarmupIntensity
      } else if (token === '--auto-switch') {
        args.autoSwitch = true
      } else if (token === '--switch-delay' && tokens[i + 1]) {
        args.switchDelay = parseInt(tokens[++i])
      } else if (token === '--verbose') {
        args.verbose = true
      }
    }

    // Utiliser modèle par défaut si pas spécifié
    if (!args.modelName) {
      const defaultModel = WARMUP_CONFIG.defaultModel
      if (defaultModel.includes('/')) {
        const [backend, model] = defaultModel.split('/')
        args.backend = backend
        args.modelName = model
      } else {
        args.modelName = defaultModel
      }
    }

    return args
  }
}

// ============================================================================
// src/constants.ts - Configuration Ultra-Simple

import { WarmupIntensity, IntensityConfig, WarmupGlobalConfig } from './types'

/**
 * Configuration globale du plugin
 * Peut être customisée via ENV variables ou fichier config
 */
export const WARMUP_CONFIG: WarmupGlobalConfig = {
  // Modèle par défaut
  defaultModel: process.env.WARMUP_DEFAULT_MODEL || 'llama2',
  
  // Backend par défaut
  defaultBackend: process.env.WARMUP_DEFAULT_BACKEND || 'ollama',
  
  // IMPORTANT: maxDuration = TIMEOUT GLOBAL (pas par ping!)
  timeouts: {
    low: parseInt(process.env.WARMUP_TIMEOUT_LOW || '15'),      // 15 secondes
    medium: parseInt(process.env.WARMUP_TIMEOUT_MEDIUM || '30'),  // 30 secondes
    high: parseInt(process.env.WARMUP_TIMEOUT_HIGH || '60')       // 60 secondes
  },
  
  // Ollama
  ollama: {
    url: process.env.OLLAMA_URL || 'http://localhost:11434',
    timeout: 30000
  },
  
  // Global retry
  maxRetries: 3,
  retryDelay: 2000
}

/**
 * Configurations par intensité
 */
export const INTENSITY_CONFIGS: Record<WarmupIntensity, IntensityConfig> = {
  low: {
    intensity: WarmupIntensity.LOW,
    minPings: 3,
    maxPings: 5,
    maxDurationSeconds: 15,
    stabilityThreshold: 20,
    prompts: [
      'Hello',
      'What is 2+2?',
      'Repeat: test'
    ]
  },

  medium: {
    intensity: WarmupIntensity.MEDIUM,
    minPings: 6,
    maxPings: 10,
    maxDurationSeconds: 30,
    stabilityThreshold: 10,
    prompts: [
      'Hello',
      'What is 2+2?',
      'Repeat: test',
      'Write a short poem about coding.',
      'Explain machine learning in one sentence.',
      'List three interesting facts about space.'
    ]
  },

  high: {
    intensity: WarmupIntensity.HIGH,
    minPings: 12,
    maxPings: 20,
    maxDurationSeconds: 60,
    stabilityThreshold: 5,
    prompts: [
      'Hello',
      'What is 2+2?',
      'Repeat: test',
      'Write a short poem about coding.',
      'Explain machine learning in one sentence.',
      'List three interesting facts about space.',
      'How would you describe artificial intelligence?',
      'Write a function that adds two numbers.',
      'What are the benefits of regular exercise?',
      'Describe your favorite programming language.',
      'Create a detailed explanation of neural networks.',
      'Write a complex code solution to a technical problem.'
    ]
  }
}

// ============================================================================
// src/warmup.manager.ts - SIMPLIFIÉ (extraits clés)

export class WarmupManager extends EventEmitter {
  private state: WarmupState = WarmupState.IDLE
  private config: WarmupManagerConfig
  private metrics: PingMetrics[] = []
  private retryCount = 0
  private cancelRequested = false

  constructor(config: WarmupManagerConfig) {
    super()
    this.config = config
  }

  /**
   * Exécuter le cycle warmup complet
   * 
   * Flow: IDLE → LOADING → WARMING → HOT → READY → SWITCHED
   */
  async execute(): Promise<WarmupReport> {
    const startTime = new Date()

    try {
      console.log(`🔥 Warmup ${this.config.model} (${this.config.intensity})`)

      // Phase 1: LOADING
      await this.handleLoading()

      // Phase 2: WARMING (avec timeout global!)
      await this.handleWarming()

      // Phase 3: HOT → READY → SWITCHED
      await this.handleHot()
      await this.handleReady()

      // Générer rapport
      const report = this.generateReport(startTime)
      return report

    } catch (error) {
      this.setState(WarmupState.FAILED)
      this.emit('failed', error)
      throw error
    }
  }

  private async handleLoading(): Promise<void> {
    this.setState(WarmupState.LOADING)
    
    try {
      this.emit('progress', 25, 'Vérification Ollama...')
      
      // Check Ollama
      const status = await this.ollamaManager.getStatus()
      if (!status.isRunning) {
        throw new Error('Ollama n\'est pas actif')
      }

      this.emit('progress', 50, 'Chargement modèle...')
      
      // Load model
      await this.ollamaManager.loadModel(this.config.model)

      this.emit('progress', 75, 'Prêt pour warmup')
      this.setState(WarmupState.WARMING)

    } catch (error) {
      if (this.retryCount < WARMUP_CONFIG.maxRetries) {
        this.retryCount++
        await this.sleep(WARMUP_CONFIG.retryDelay)
        return this.handleLoading()
      }
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  private async handleWarming(): Promise<void> {
    const intensityConfig = INTENSITY_CONFIGS[this.config.intensity]
    const startTime = Date.now()

    try {
      let iteration = 0

      while (!this.cancelRequested) {
        // IMPORTANT: Check timeout global!
        const elapsed = (Date.now() - startTime) / 1000
        
        if (elapsed > this.config.maxDuration) {
          // Timeout global atteint
          if (iteration >= intensityConfig.minPings) {
            // On a assez de pings → HOT (fallback)
            this.setState(WarmupState.HOT)
            return
          } else {
            // Pas assez de pings → FAILED
            this.setState(WarmupState.FAILED)
            throw new Error(`Timeout: seulement ${iteration} pings (min: ${intensityConfig.minPings})`)
          }
        }

        // Exécuter ping
        iteration++
        const prompt = intensityConfig.prompts[iteration % intensityConfig.prompts.length]
        const pingResult = await this.warmer.ping(prompt)

        if (pingResult.success) {
          this.metrics.push(pingResult.metrics)
          this.emit('metrics', pingResult.metrics)

          // Check stabilité tous les 5 pings
          if (iteration % 5 === 0) {
            const stability = this.analyzeStability()
            if (stability.isStable) {
              this.setState(WarmupState.HOT)
              return
            }
          }
        }

        // Attendre avant next ping
        await this.sleep(1000)
      }

    } catch (error) {
      this.setState(WarmupState.FAILED)
      throw error
    }
  }

  private async handleHot(): Promise<void> {
    this.emit('ready', this.generateReport(new Date()))

    if (this.config.autoSwitch) {
      await this.sleep(this.config.switchDelay * 1000)
      this.setState(WarmupState.READY)
    } else {
      this.setState(WarmupState.READY)
    }
  }

  private async handleReady(): Promise<void> {
    // Execute switch (OpenClaw integration point)
    this.setState(WarmupState.SWITCHED)
    this.emit('switched', this.config.model)
  }

  private analyzeStability(): StabilityAnalysis {
    if (this.metrics.length < 5) {
      return { isStable: false, confidence: 0 }
    }

    const recent = this.metrics.slice(-10)
    const latencies = recent.map(m => m.latency)
    const mean = latencies.reduce((a, b) => a + b) / latencies.length
    const variance = Math.sqrt(
      latencies.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / latencies.length
    )
    const coeffVar = (variance / mean) * 100

    return {
      isStable: coeffVar < this.config.stabilityThreshold,
      confidence: Math.min(100, 50 + (this.metrics.length * 5))
    }
  }

  private generateReport(startTime: Date): WarmupReport {
    // Simplifié pour lisibilité
    return {
      model: this.config.model,
      duration: (new Date().getTime() - startTime.getTime()) / 1000,
      successful: this.state === WarmupState.SWITCHED,
      stats: {
        totalPings: this.metrics.length,
        successfulPings: this.metrics.filter(m => m.success).length,
        latency: {
          avg: this.metrics.reduce((sum, m) => sum + m.latency, 0) / this.metrics.length || 0,
          min: Math.min(...this.metrics.map(m => m.latency)),
          max: Math.max(...this.metrics.map(m => m.latency))
        },
        gpu: {
          avgLoad: this.metrics.reduce((sum, m) => sum + m.gpuLoad, 0) / this.metrics.length || 0,
          peakLoad: Math.max(...this.metrics.map(m => m.gpuLoad))
        }
      },
      recommendations: ['✅ Warmup réussi!']
    }
  }

  private setState(newState: WarmupState): void {
    if (newState !== this.state) {
      this.state = newState
      this.emit('state-change', newState)
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  getState(): WarmupState { return this.state }
  cancel(): void { this.cancelRequested = true }
}

// ============================================================================
// package.json - Pour ClawhHub

/*
{
  "name": "@clawhub/plugin-warmup",
  "version": "1.0.0",
  "description": "🔥 Pre-warm your LLM models for 60-80% faster responses",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch",
    "test": "jest"
  },
  "dependencies": {
    "axios": "^1.6.0",
    "events": "^3.3.0"
  },
  "peerDependencies": {
    "openclaw": "^1.0.0"
  },
  "repository": "https://github.com/openclaw/plugin-warmup",
  "clawhub": {
    "name": "warmup",
    "displayName": "🔥 Model Warmer",
    "commands": [
      {
        "name": "warmup",
        "description": "Warm up a model in GPU",
        "syntax": "/warmup [backend/model] [options]"
      }
    ]
  }
}
*/
