// warmup-plugin/src/ollama-manager.ts

import axios, { AxiosInstance } from 'axios'
import { OllamaStatus, OllamaModel, GPUMetrics } from './types'

/**
 * OllamaManager - Gère toutes les interactions avec Ollama
 */
export class OllamaManager {
  private client: AxiosInstance
  private baseUrl: string

  constructor(baseUrl: string = 'http://localhost:11434') {
    this.baseUrl = baseUrl
    this.client = axios.create({
      baseURL: baseUrl,
      timeout: 30000
    })
  }

  /**
   * Vérifier le statut d'Ollama
   */
  async getStatus(): Promise<OllamaStatus> {
    try {
      const response = await this.client.get('/api/tags')
      
      return {
        isRunning: true,
        version: '1.0.0', // À récupérer
        models: response.data.models || [],
        loadedModel: undefined,
        gpuAvailable: await this.checkGPUAvailable()
      }
    } catch (error) {
      return {
        isRunning: false,
        models: [],
        gpuAvailable: false
      }
    }
  }

  /**
   * Vérifier si un modèle existe localement
   */
  async modelExists(modelName: string): Promise<boolean> {
    try {
      const status = await this.getStatus()
      return status.models.some(m => m.name === modelName || m.name.includes(modelName))
    } catch {
      return false
    }
  }

  /**
   * Télécharger un modèle
   */
  async pullModel(modelName: string): Promise<void> {
    try {
      // Utiliser streaming pour les gros fichiers
      const response = await this.client.post('/api/pull', {
        name: modelName
      })
      
      console.log(`Modèle ${modelName} téléchargé`)
    } catch (error) {
      throw new Error(`Échec du téléchargement de ${modelName}: ${error}`)
    }
  }

  /**
   * Charger un modèle en VRAM
   */
  async loadModel(modelName: string): Promise<void> {
    try {
      const response = await this.client.post('/api/generate', {
        model: modelName,
        prompt: 'test',
        stream: false
      })
      
      console.log(`Modèle ${modelName} chargé en VRAM`)
    } catch (error) {
      throw new Error(`Échec du chargement de ${modelName}: ${error}`)
    }
  }

  /**
   * Décharger un modèle
   */
  async unloadModel(modelName: string): Promise<void> {
    try {
      // Ollama décharge automatiquement après un timeout
      // On peut forcer en chargeant un petit modèle ou faire une requête vide
      console.log(`Modèle ${modelName} marqué pour déchargement`)
    } catch (error) {
      throw new Error(`Échec du déchargement de ${modelName}: ${error}`)
    }
  }

  /**
   * Faire un ping (requête de test)
   */
  async ping(modelName: string, prompt: string): Promise<{
    latency: number
    responseLength: number
    timeToFirstToken: number
    tokensPerSecond: number
    success: boolean
    error?: Error
  }> {
    const startTime = Date.now()
    
    try {
      const response = await this.client.post('/api/generate', {
        model: modelName,
        prompt: prompt,
        stream: false,
        options: {
          num_predict: 50 // Limiter la réponse pour les tests
        }
      })
      
      const latency = Date.now() - startTime
      const text = response.data.response || ''
      
      return {
        latency,
        responseLength: text.length,
        timeToFirstToken: latency, // Simplifié
        tokensPerSecond: (text.length / 4) / (latency / 1000), // Estimation
        success: true
      }
    } catch (error) {
      return {
        latency: Date.now() - startTime,
        responseLength: 0,
        timeToFirstToken: 0,
        tokensPerSecond: 0,
        success: false,
        error: error as Error
      }
    }
  }

  /**
   * Vérifier la disponibilité du GPU
   */
  async checkGPUAvailable(): Promise<boolean> {
    try {
      // Essayer nvidia-smi
      const { execSync } = require('child_process')
      const output = execSync('nvidia-smi --query-gpu=index --format=csv,noheader', {
        encoding: 'utf-8',
        stdio: 'pipe'
      })
      
      return output.trim().length > 0
    } catch {
      return false
    }
  }

  /**
   * Obtenir les métriques GPU
   */
  async getGPUMetrics(): Promise<GPUMetrics> {
    try {
      const { execSync } = require('child_process')
      
      const query = 'utilization.gpu,memory.used,memory.total,temperature.gpu'
      const output = execSync(
        `nvidia-smi --query-gpu=${query} --format=csv,noheader`,
        { encoding: 'utf-8' }
      )
      
      const [load, memUsed, memTotal, temp] = output.trim().split(',').map(s => s.trim())
      
      return {
        load: parseInt(load) || 0,
        memoryUsed: parseInt(memUsed) || 0,
        memoryTotal: parseInt(memTotal) || 0,
        memoryFree: (parseInt(memTotal) - parseInt(memUsed)) || 0,
        temperature: parseFloat(temp) || 0,
        powerUsage: 0,
        powerLimit: 0
      }
    } catch {
      return {
        load: 0,
        memoryUsed: 0,
        memoryTotal: 0,
        memoryFree: 0,
        temperature: 0,
        powerUsage: 0,
        powerLimit: 0
      }
    }
  }

  /**
   * Estimer la taille du modèle
   */
  async estimateModelSize(modelName: string): Promise<number> {
    // Approximations communes (en MB)
    const sizes: Record<string, number> = {
      'llama2': 3826,
      'llama2:7b': 3826,
      'llama2:13b': 7366,
      'mistral': 3826,
      'neural-chat': 3826,
      'codellama': 3826,
      'codellama:7b-instruct': 3826,
      'codellama:13b-instruct': 7366
    }
    
    const key = Object.keys(sizes).find(k => 
      modelName.toLowerCase().includes(k.toLowerCase())
    )
    
    return sizes[key || 'llama2'] || 3826
  }
}

// ============================================================================
// warmup-plugin/src/warmer.ts

import { PingMetrics, PingResult } from './types'

/**
 * Warmer - Gère la logique de réchauffement (pinging)
 */
export class Warmer {
  private ollamaManager: OllamaManager
  private verbose: boolean
  private prompts = [
    'Hello',
    'What is 2+2?',
    'Repeat: test',
    'Write a short poem about coding.',
    'Explain machine learning in one sentence.',
    'List three interesting facts about space.',
    'How would you describe artificial intelligence?',
    'Write a function that adds two numbers.',
    'What are the benefits of regular exercise?',
    'Describe your favorite programming language.'
  ]

  constructor(ollamaManager: OllamaManager, verbose: boolean = false) {
    this.ollamaManager = ollamaManager
    this.verbose = verbose
  }

  /**
   * Exécuter un ping simple
   */
  async ping(prompt: string): Promise<PingResult> {
    const startTime = Date.now()
    
    try {
      const result = await this.ollamaManager.ping('llama2', prompt)
      
      const gpuMetrics = await this.ollamaManager.getGPUMetrics()
      
      const metrics: PingMetrics = {
        timestamp: new Date(),
        iteration: 0,
        prompt,
        promptLength: prompt.length,
        responseLength: result.responseLength,
        latency: result.latency,
        timeToFirstToken: result.timeToFirstToken,
        tokensPerSecond: result.tokensPerSecond,
        gpuLoad: gpuMetrics.load,
        gpuMemory: gpuMetrics.memoryUsed,
        gpuTemp: gpuMetrics.temperature,
        gpuMemoryPeak: gpuMetrics.memoryUsed,
        success: result.success,
        error: result.error?.message
      }
      
      return {
        success: result.success,
        metrics
      }
      
    } catch (error) {
      return {
        success: false,
        metrics: {
          timestamp: new Date(),
          iteration: 0,
          prompt,
          promptLength: prompt.length,
          responseLength: 0,
          latency: Date.now() - startTime,
          timeToFirstToken: 0,
          tokensPerSecond: 0,
          gpuLoad: 0,
          gpuMemory: 0,
          gpuTemp: 0,
          gpuMemoryPeak: 0,
          success: false,
          error: (error as Error).message
        },
        error: error as Error
      }
    }
  }

  /**
   * Générer un prompt basé sur l'itération
   */
  getPromptForIteration(iteration: number): string {
    return this.prompts[iteration % this.prompts.length]
  }
}

// ============================================================================
// warmup-plugin/src/metrics-collector.ts

import { PingMetrics, GPUMetrics } from './types'

/**
 * MetricsCollector - Collecte et agrège les métriques
 */
export class MetricsCollector {
  private baseline: GPUMetrics | null = null
  private metrics: PingMetrics[] = []

  setBaseline(metrics: GPUMetrics): void {
    this.baseline = metrics
  }

  recordMetric(metric: PingMetrics): void {
    this.metrics.push(metric)
  }

  getMetrics(): PingMetrics[] {
    return [...this.metrics]
  }

  getAverageMemory(): number {
    if (!this.metrics.length) return 0
    return this.metrics.reduce((sum, m) => sum + m.gpuMemory, 0) / this.metrics.length
  }

  getPeakMemory(): number {
    if (!this.metrics.length) return 0
    return Math.max(...this.metrics.map(m => m.gpuMemoryPeak))
  }

  getAverageLatency(): number {
    if (!this.metrics.length) return 0
    return this.metrics.reduce((sum, m) => sum + m.latency, 0) / this.metrics.length
  }

  clear(): void {
    this.metrics = []
    this.baseline = null
  }
}

// ============================================================================
// warmup-plugin/src/constants.ts

import { IntensityConfig, WarmupIntensity, WarmupGlobalConfig } from './types'

/**
 * Configurations par intensité
 */
export const INTENSITY_CONFIGS: Record<WarmupIntensity, IntensityConfig> = {
  low: {
    intensity: WarmupIntensity.LOW,
    minPings: 3,
    maxPings: 5,
    maxDurationSeconds: 15,
    prompts: [
      'Hello',
      'What is 2+2?',
      'Repeat: test'
    ],
    stabilityThreshold: 20, // 20% variance acceptable
    batchSize: 1,
    delayBetweenPings: 1000
  },

  medium: {
    intensity: WarmupIntensity.MEDIUM,
    minPings: 6,
    maxPings: 10,
    maxDurationSeconds: 30,
    prompts: [
      'Hello',
      'What is 2+2?',
      'Repeat: test',
      'Write a short poem about coding.',
      'Explain machine learning in one sentence.',
      'List three interesting facts about space.'
    ],
    stabilityThreshold: 10, // 10% variance acceptable
    batchSize: 1,
    delayBetweenPings: 2000
  },

  high: {
    intensity: WarmupIntensity.HIGH,
    minPings: 12,
    maxPings: 20,
    maxDurationSeconds: 60,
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
    ],
    stabilityThreshold: 5, // 5% variance acceptable
    batchSize: 1,
    delayBetweenPings: 1000
  }
}

/**
 * Configuration globale du plugin
 */
export const WARMUP_CONFIG: WarmupGlobalConfig = {
  ollamaUrl: process.env.OLLAMA_URL || 'http://localhost:11434',
  gpuCheckInterval: 500,
  maxRetries: 3,
  retryDelay: 2000,
  timeoutDuration: 300000, // 5 minutes
  defaultIntensity: WarmupIntensity.MEDIUM,
  enableMetrics: true,
  logLevel: (process.env.LOG_LEVEL as any) || 'info'
}
