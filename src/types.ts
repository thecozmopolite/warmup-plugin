// warmup-plugin/src/types.ts

/**
 * États du cycle de vie du warmup
 */
export enum WarmupState {
  IDLE = 'IDLE',           // En attente
  LOADING = 'LOADING',     // Chargement du modèle
  WARMING = 'WARMING',     // Phase de réchauffement
  HOT = 'HOT',             // Modèle chaud et prêt
  READY = 'READY',         // En attente de switch
  SWITCHED = 'SWITCHED',   // Switch effectué
  FAILED = 'FAILED',       // Erreur
  CANCELLED = 'CANCELLED'  // Annulé par l'utilisateur
}

/**
 * Niveaux d'intensité de warmup
 */
export enum WarmupIntensity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high'
}

/**
 * Codes d'erreur warmup
 */
export enum WarmupErrorCode {
  // Ollama
  OLLAMA_NOT_RUNNING = 'OLLAMA_001',
  MODEL_NOT_FOUND = 'OLLAMA_002',
  PULL_FAILED = 'OLLAMA_003',
  LOAD_FAILED = 'OLLAMA_004',
  
  // GPU
  GPU_NOT_AVAILABLE = 'GPU_001',
  INSUFFICIENT_VRAM = 'GPU_002',
  GPU_ERROR = 'GPU_003',
  
  // Warmup
  WARMING_TIMEOUT = 'WARMUP_001',
  UNSTABLE_STATE = 'WARMUP_002',
  PING_FAILED = 'WARMUP_003',
  
  // Switching
  SWITCH_FAILED = 'SWITCH_001',
  CLEANUP_FAILED = 'CLEANUP_001'
}

/**
 * Arguments du commande /warmup
 */
export interface WarmupArgs {
  modelName: string
  backend: string
  intensity: WarmupIntensity
  maxDuration: number
  stabilityThreshold: number
  autoSwitch: boolean
  switchDelay: number
  prompts?: string
  batchSize: number
  verbose: boolean
}

/**
 * Métriques collectées à chaque ping
 */
export interface PingMetrics {
  // Timing
  timestamp: Date
  iteration: number
  
  // Requête
  promptLength: number
  prompt: string
  
  // Réponse
  responseLength: number
  latency: number // ms
  timeToFirstToken: number // ms
  tokensPerSecond: number
  
  // GPU
  gpuLoad: number // %
  gpuMemory: number // MB (utilisée)
  gpuTemp: number // °C
  gpuMemoryPeak: number // MB (pic)
  
  // Qualité
  success: boolean
  error?: string
  
  // Calculs dérivés
  isStable?: boolean
  variance?: number
}

/**
 * Métriques GPU brutes
 */
export interface GPUMetrics {
  load: number // %
  memoryUsed: number // MB
  memoryTotal: number // MB
  memoryFree: number // MB
  temperature: number // °C
  powerUsage: number // W
  powerLimit: number // W
}

/**
 * Status d'Ollama
 */
export interface OllamaStatus {
  isRunning: boolean
  version?: string
  models: OllamaModel[]
  loadedModel?: string
  gpuAvailable: boolean
}

/**
 * Modèle Ollama
 */
export interface OllamaModel {
  name: string
  size: number
  digest: string
  modifiedAt: Date
  quantization: string
}

/**
 * Résultat d'un ping
 */
export interface PingResult {
  success: boolean
  metrics: PingMetrics
  error?: Error
}

/**
 * Configuration de warmup par intensité
 */
export interface IntensityConfig {
  intensity: WarmupIntensity
  minPings: number
  maxPings: number
  maxDurationSeconds: number
  prompts: string[]
  stabilityThreshold: number // variance % acceptable
  batchSize: number // pings parallèles
  delayBetweenPings: number // ms
}

/**
 * Rapport final de warmup
 */
export interface WarmupReport {
  // Infos générales
  model: string
  backend: string
  intensity: WarmupIntensity
  
  // Timeline
  startTime: Date
  endTime: Date
  duration: number // secondes
  
  // Résultat
  state: WarmupState
  successful: boolean
  
  // Historique
  metrics: PingMetrics[]
  
  // Statistiques
  stats: {
    totalPings: number
    successfulPings: number
    failedPings: number
    
    latency: {
      avg: number
      min: number
      max: number
      stdDev: number
      variance: number
    }
    
    throughput: {
      avg: number
      min: number
      max: number
    }
    
    gpu: {
      avgLoad: number
      peakLoad: number
      avgMemory: number
      peakMemory: number
    }
    
    stability: {
      isStable: boolean
      stabilityScore: number // 0-100
      convergenceIterations: number
    }
  }
  
  // Recommandations
  recommendations: string[]
  
  // Erreurs
  errors: Array<{
    iteration: number
    error: string
    code: WarmupErrorCode
  }>
}

/**
 * Configuration du WarmupManager
 */
export interface WarmupManagerConfig {
  model: string
  backend: string
  intensity: WarmupIntensity
  maxDuration: number
  stabilityThreshold: number
  autoSwitch: boolean
  switchDelay: number
  verbose: boolean
  ollamaUrl: string
}

/**
 * Événements émis par le WarmupManager
 */
export interface WarmupEvents {
  'state-change': [state: WarmupState, previousState: WarmupState]
  'metrics': [metrics: PingMetrics]
  'ready': [report: WarmupReport]
  'failed': [error: Error, report?: WarmupReport]
  'switched': [oldModel: string, newModel: string]
  'progress': [progress: number, message: string]
}

/**
 * Options de configuration globale
 */
export interface WarmupGlobalConfig {
  ollamaUrl: string
  gpuCheckInterval: number // ms
  maxRetries: number
  retryDelay: number // ms
  timeoutDuration: number // ms
  defaultIntensity: WarmupIntensity
  enableMetrics: boolean
  logLevel: 'debug' | 'info' | 'warn' | 'error'
}

/**
 * Résultat du switch de modèle
 */
export interface SwitchResult {
  success: boolean
  oldModel: string
  newModel: string
  switchTime: number // ms
  error?: Error
}

/**
 * Configuration par modèle
 */
export interface ModelConfig {
  name: string
  recommendedIntensity: WarmupIntensity
  minVram: number // MB
  maxVram: number // MB
  estimatedWarmupTime: number // secondes
  prompts?: string[]
  notes?: string
}

/**
 * Stabilité des métriques
 */
export interface StabilityAnalysis {
  isStable: boolean
  latencyStdDev: number
  gpuLoadVariance: number
  convergenceIteration: number
  confidenceScore: number // 0-100
  reasons: string[]
}
