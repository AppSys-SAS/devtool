import { computed, shallowRef } from 'vue'
import type { BootstrapTaskPayload, CommandInputValue } from '@appsys-sas/devtool-shared'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import wsStore from './ws'

/**
 * What the machine may need: the entries of the bootstrap and where each stands.
 */
class BootstrapStore {
  tasks = shallowRef<BootstrapTaskPayload[]>([])

  /** The entries whose action is needed. */
  todo = computed(() => this.tasks.value.filter(task => task.status === 'todo'))

  /** The entries to do that were not put off. */
  proposed = computed(() => this.todo.value.filter(task => !task.postponed))

  /** The entries whose action the developer waits for. */
  attended = computed(() => this.tasks.value.filter(task => task.attended))

  /** Whether an entry is being checked. */
  checking = computed(() => this.tasks.value.some(task => task.checking))

  /** Whether the developer asked for the entries to do, even while an action runs. */
  asked = useKeptState(() => 'bootstrap-asked', () => false, isBoolean)

  /**
   * Takes the entries sent by the server.
   * @param tasks The entries.
   */
  load (tasks: BootstrapTaskPayload[]): void {
    this.tasks.value = tasks
  }

  /**
   * Runs the action of an entry.
   * @param slug The entry.
   * @param inputs The values typed for the inputs of its command, in order.
   */
  run (slug: string, inputs: CommandInputValue[]): void {
    this.asked.value = false
    wsStore.send('bootstrapRun', { slug, inputs })
  }

  /**
   * Puts every entry proposed off until its next check.
   */
  postpone (): void {
    this.asked.value = false
    wsStore.send('bootstrapLater', { slugs: this.proposed.value.map(task => task.slug) })
  }

  /**
   * Proposes every entry to do again, those put off included.
   */
  propose (): void {
    this.asked.value = true
    wsStore.send('bootstrapPropose', {})
  }

  /**
   * Checks every entry now.
   */
  check (): void {
    wsStore.send('bootstrapCheck', {})
  }
}

export default new BootstrapStore()
