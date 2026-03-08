// warmup-plugin/src/warmup.command.ts - VERSION COMPLÈTE AVEC LOGIQUE DES 3 CAS

import { WarmupManager } from './warmup.manager'
import { OllamaManager } from './ollama.manager'
import { WarmupIntensity } from './types'
import { WARMUP_CONFIG, INTENSITY_CONFIGS } from './constants'

/**
 * WarmupCommand - Commande /warmup pour OpenClaw
 * 
 * Syntaxe:
 *   /warmup                                    (CAS 3: Use default or list)
 *   /warmup ollama/mistral                     (CAS 1: Specific model)
 *   /warmup ollama/lfm2.5-thinking:latest     (CAS 1: Specific with tag)
 *   /warmup --intensity high --auto-switch    (CAS 2/3: With options)
 */
export class WarmupCommand {
  name = 'warmup'
  description = 'Pré-charge un modèle dans le GPU'
  
  private ollamaManager: OllamaManager

  constructor() {
    this.ollamaManager = new OllamaManager(WARMUP_CONFIG.ollama.url)
  }

  /**
   * Exécuter la commande /warmup
   */
  async execute(input: string, context: any): Promise<void> {
    try {
      // Parser arguments
      const args = this.parseArgs(input)
      
      // ===== CAS 3: Rien spécifié et pas de default =====
      if (!args.modelName) {
        const defaultModel = WARMUP_CONFIG.defaultModel
        
        if (!defaultModel) {
          // No model specified, no default configured
          // Show available models
          return this.handleNoModelSpecified(context)
        }
        
        // Use default model
        if (defaultModel.includes('/')) {
          const [backend, model] = defaultModel.split('/')
          args.backend = backend
          args.modelName = model
        } else {
          args.modelName = defaultModel
        }
      }

      // ===== CAS 1 & 2: Model spécifié ou default trouvé =====
      // Procéder avec le warmup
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

      // Setup event listeners
      if (args.verbose) {
        manager.on('state-change', (newState: any) => {
          context.log(`[Warmup STATE] ${newState}`)
        })
      }

      manager.on('progress', (progress: number, message: string) => {
        if (args.verbose) {
          context.log(`[${progress}%] ${message}`)
        }
      })

      manager.on('metrics', (metrics: any) => {
        if (args.verbose) {
          context.log(
            `[Warmup PING] latency=${metrics.latency}ms, ` +
            `gpu=${metrics.gpuLoad}%, ` +
            `throughput=${metrics.tokensPerSecond.toFixed(1)} tok/s`
          )
        }
      })

      manager.on('ready', (report: any) => {
        context.sendMessage(`
✅ Modèle ${report.model} est CHAUD et prêt!

📊 STATISTIQUES:
   • Latence moyenne: ${report.stats.latency.avg.toFixed(0)}ms
   • GPU Load: ${report.stats.gpu.avgLoad.toFixed(0)}%
   • Stabilité: ${report.stats.stability.stabilityScore.toFixed(0)}/100
   • Pings réussis: ${report.stats.successfulPings}/${report.stats.totalPings}
   • Durée: ${report.duration.toFixed(1)}s

💡 Recommandations:
${report.recommendations.map((r: string) => `   • ${r}`).join('\n')}
        `)
      })

      manager.on('switched', () => {
        context.sendMessage('🎉 Modèle switché avec succès!')
      })

      manager.on('failed', (error: Error) => {
        context.sendMessage(`❌ Erreur: ${error.message}`)
      })

      // Exécuter le warmup
      await manager.execute()

    } catch (error) {
      context.sendMessage(`❌ Erreur: ${error}`)
    }
  }

  /**
   * ===== CAS 3: Gérer "pas de modèle spécifié, pas de default" =====
   * 
   * Options:
   * 1. Afficher les modèles disponibles (RECOMMANDÉ)
   * 2. Auto-select le plus petit
   * 3. Erreur simple
   */
  private async handleNoModelSpecified(context: any): Promise<void> {
    try {
      // Vérifier que Ollama est actif
      const status = await this.ollamaManager.getStatus()
      
      if (!status.isRunning) {
        context.sendMessage(`
❌ Ollama n'est pas actif!

Pour lancer Ollama:
  ollama serve

Puis réessayez:
  /warmup
        `)
        return
      }

      // Pas de modèles disponibles
      if (!status.models || status.models.length === 0) {
        context.sendMessage(`
❌ Pas de modèles trouvés sur Ollama!

Pour télécharger un modèle:
  ollama pull llama2
  ollama pull mistral
  ollama pull neural-chat
  ollama pull lfm2.5-thinking:latest

Ou visitez la galerie: https://ollama.ai/library

Après installation, réessayez:
  /warmup
        `)
        return
      }

      // ===== OPTION A: Afficher les modèles disponibles (RECOMMANDÉ) =====
      // Afficher liste + instructions
      const modelsList = status.models
        .map((model: any, i: number) => {
          const sizeGB = (model.size / (1024 * 1024 * 1024)).toFixed(1)
          return `  ${i + 1}. ${model.name} (${sizeGB}GB)`
        })
        .join('\n')

      context.sendMessage(`
❌ Pas de modèle spécifié et pas de modèle par défaut configuré!

📦 Modèles disponibles sur Ollama:

${modelsList}

💡 UTILISATION:

1️⃣  Spécifier le modèle directement:
  /warmup ollama/mistral
  /warmup ollama/llama2:7b
  /warmup ollama/lfm2.5-thinking:latest

2️⃣  Ou configurer un modèle par défaut (recommandé):
  
  Avec variable d'environnement:
    export WARMUP_DEFAULT_MODEL=ollama/mistral:latest
    /warmup
  
  Ou dans fichier .env:
    WARMUP_DEFAULT_MODEL=ollama/llama2
    /warmup

3️⃣  Avec options:
  /warmup ollama/mistral --intensity high --auto-switch
  /warmup ollama/lfm2.5-thinking:latest --intensity medium
  /warmup --intensity low --verbose

📖 Options disponibles:
  --intensity <low|medium|high>   (default: medium)
  --auto-switch                   Auto-switch après warmup
  --switch-delay <seconds>        Délai avant switch (default: 10)
  --verbose                       Logs détaillés
      `)

      // ===== OPTION B (Alternative): Auto-select le plus petit =====
      // Décommentez si vous préférez auto-select:
      /*
      const smallestModel = status.models.reduce((smallest: any, current: any) =>
        current.size < smallest.size ? current : smallest
      )

      context.sendMessage(`
⚠️  Pas de modèle par défaut. Auto-sélection: ${smallestModel.name}

🔥 Warming ${smallestModel.name}...
      `)

      // Récursif call avec le modèle auto-sélectionné
      return this.execute(`ollama/${smallestModel.name}`, context)
      */

    } catch (error) {
      context.sendMessage(`
❌ Erreur lors de la récupération des modèles: ${error}

Assurez-vous que Ollama est actif:
  ollama serve

Puis réessayez:
  /warmup ollama/mistral
      `)
    }
  }

  /**
   * Parser les arguments de la commande
   * 
   * Formats supportés:
   *   /warmup
   *   /warmup ollama/mistral
   *   /warmup ollama/lfm2.5-thinking:latest
   *   /warmup ollama/llama2:7b --intensity high --auto-switch
   *   /warmup --intensity low --verbose
   */
  private parseArgs(input: string): {
    modelName: string
    backend: string
    intensity: WarmupIntensity
    autoSwitch: boolean
    switchDelay: number
    verbose: boolean
  } {
    const tokens = input.trim().split(/\s+/)
    
    const args = {
      modelName: '',
      backend: 'ollama',
      intensity: WarmupIntensity.MEDIUM,
      autoSwitch: false,
      switchDelay: 10,
      verbose: false
    }

    // Parser le modèle (premier token si pas d'option)
    if (tokens.length > 0 && tokens[0] && !tokens[0].startsWith('--')) {
      const modelToken = tokens[0]
      
      if (modelToken.includes('/')) {
        // Format: backend/model ou backend/model:tag
        const [backend, model] = modelToken.split('/')
        args.backend = backend
        args.modelName = model
      } else {
        // Format: model (assume ollama backend)
        args.modelName = modelToken
      }
    }

    // Parser les options
    for (let i = 1; i < tokens.length; i++) {
      const token = tokens[i]
      const nextToken = tokens[i + 1]

      if (token === '--intensity' && nextToken && !nextToken.startsWith('--')) {
        args.intensity = nextToken as WarmupIntensity
        i++
      } else if (token === '--auto-switch') {
        args.autoSwitch = true
      } else if (token === '--switch-delay' && nextToken && !nextToken.startsWith('--')) {
        args.switchDelay = parseInt(nextToken)
        i++
      } else if (token === '--verbose') {
        args.verbose = true
      }
    }

    return args
  }
}

/**
 * Plugin entry point
 */
export class WarmupPlugin {
  register(openclaw: any): void {
    openclaw.commands.register(new WarmupCommand())
    console.log('✅ Plugin warmup enregistré')
  }
}

// ============================================================================
// EXEMPLES D'UTILISATION
// ============================================================================

/*

EXEMPLE 1: Model spécifié (CAS 1)
──────────────────────────────────
User: /warmup ollama/lfm2.5-thinking:latest
Result: Charge et chauffe lfm2.5-thinking:latest


EXEMPLE 2: Model par défaut (CAS 2)
────────────────────────────────────
$ export WARMUP_DEFAULT_MODEL=ollama/mistral:latest
User: /warmup
Result: Charge et chauffe mistral (du default)


EXEMPLE 3: Rien spécifié, pas de default (CAS 3)
──────────────────────────────────────────────────
User: /warmup
Output:
  ❌ Pas de modèle spécifié...
  📦 Modèles disponibles:
    1. llama2:7b (3.8GB)
    2. mistral:latest (3.8GB)
    3. lfm2.5-thinking:latest (7.3GB)
  
  💡 Usage: /warmup ollama/mistral
  
  Ou configurer: export WARMUP_DEFAULT_MODEL=ollama/mistral


EXEMPLE 4: Options
──────────────────
User: /warmup ollama/llama2:7b --intensity high --auto-switch
Result: Charge llama2 avec HIGH intensity et auto-switch


EXEMPLE 5: Avec verbose
────────────────────────
User: /warmup ollama/mistral --verbose
Output:
  [Warmup STATE] IDLE → LOADING
  [0%] Vérification Ollama...
  [25%] Chargement modèle...
  [Warmup PING] latency=125ms, gpu=80%, throughput=32.5 tok/s
  ...
  [Warmup STATE] HOT!
  [100%] Terminé!

*/
