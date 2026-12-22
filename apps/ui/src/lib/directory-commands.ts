import {
  commandInputs,
  defaultCommandInputs,
  expandCommandArgs,
  missingCommandInputs,
  type CommandArg,
  type CommandInputValue,
  type DirectoryDefinition,
  type DirectoryExtra,
  type ProjectDefinition
} from '@appsys-sas/devtool-shared'
import type { RouteLocationRaw } from 'vue-router'
import router from '@/router'
import commandInputsStore from '@/stores/command-inputs'
import commandRunsStore from '@/stores/command-runs'
import type { CommandStreamStore } from '@/stores/command-stream'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

/**
 * Gives the icon declared in the metadata of a project, a directory or a command.
 * @param meta The metadata.
 * @param fallback The icon used when none is declared.
 * @returns Its Iconify name, a bare name being taken from Lucide.
 */
export function iconFromMeta (meta: unknown, fallback = 'ph:terminal'): string {
  const icon = typeof meta === 'object' && meta !== null ? (meta as { icon?: unknown }).icon : null
  if (typeof icon !== 'string' || !icon.trim()) {
    return fallback
  }

  return icon.includes(':') ? icon.trim() : `lucide:${icon.trim()}`
}

/**
 * Gives a command line, each input shown as `<name>`.
 * @param args The arguments of the command.
 * @returns The command line.
 */
export function commandLine (args: CommandArg[]): string {
  return args.map(arg => (typeof arg === 'string' ? arg : `<${arg.name}>`)).join(' ')
}

/**
 * Gives the name shown for a command of a directory.
 * @param command The command.
 * @returns Its name, else its command line for the main command, else its slug.
 */
export function commandName (command: DirectoryExtra): string {
  return command.name || (command.slug === 'main' ? commandLine(command.args) : command.slug)
}

/**
 * Gives the values of the inputs of a command: those typed in the dialog when asked for, or when its
 * default values leave a required choice empty; its default values otherwise.
 * @param command The command.
 * @param ask Whether the dialog is shown even when the default values are enough.
 * @param run Receives the values.
 */
export function withInputs (command: DirectoryExtra, ask: boolean, run: (inputs: CommandInputValue[]) => void): void {
  const defaults = defaultCommandInputs(command.args)
  if (!defaults.length || (!ask && !missingCommandInputs(command.args, defaults).length)) {
    run(defaults)
    return
  }
  commandInputsStore.ask(command, run)
}

/** How a command of a directory runs. */
export interface RunDirectoryCommandOptions {
  /** Whether the interface then shows the terminal of the command. */
  redirect?: boolean
  /** The values of its inputs; without them, they are asked in a dialog. */
  inputs?: CommandInputValue[]
  /** Whether the command starts on its own, with its default values when they are enough. */
  automatic?: boolean
  /** Runs once the command is finished, the command then running in the background. */
  onFinished?: () => void
}

/**
 * Runs a command of a directory: detached, in the background with its questions in a dialog, or in
 * a terminal, once the values of its inputs are known.
 * @param projectSlug The slug of the project.
 * @param directorySlug The slug of the directory.
 * @param command The command.
 * @param options How it runs.
 */
export function runDirectoryCommand (projectSlug: string, directorySlug: string, command: DirectoryExtra, options: RunDirectoryCommandOptions = {}): void {
  const { redirect = true, inputs, automatic = false, onFinished } = options
  if (!inputs) {
    withInputs(command, !automatic, values => runDirectoryCommand(projectSlug, directorySlug, command, { ...options, inputs: values }))
    return
  }

  const args = expandCommandArgs(command.args, inputs)
  const name = [commandName(command), ...expandCommandArgs(commandInputs(command.args), inputs)].join(' ')
  if (command.detached) {
    wsStore.newCommandDetached(projectSlug, directorySlug, args, command.env, { command: command.slug, inputs })
    return
  }

  if (command.prompt || onFinished) {
    commandRunsStore.start({
      projectSlug,
      directorySlug,
      args,
      env: command.env,
      killSignal: command.killSignal,
      notifications: command.notifications,
      name,
      command: command.slug,
      inputs,
      onFinished
    })
    return
  }

  wsStore.newCommandStream(
    projectSlug,
    directorySlug,
    false,
    args,
    command.env,
    command.killSignal,
    command.notifications,
    name,
    { redirect, command: command.slug, inputs }
  )
}

/**
 * Gives the route of the page of a command of a directory.
 * @param projectSlug The slug of the project.
 * @param directorySlug The slug of the directory.
 * @param commandSlug The slug of the command.
 * @returns The route.
 */
export function directoryCommandRoute (projectSlug: string, directorySlug: string, commandSlug: string): RouteLocationRaw {
  return { name: 'directory-command', params: { projectSlug, directorySlug, commandSlug } }
}

/**
 * Starts a command of a directory without leaving the current page: as its main command when it is one and
 * the main terminal of the directory, if any, runs it; else in a terminal of its own. Its inputs are asked
 * in a dialog when not given and needed.
 * @param projectSlug The slug of the project.
 * @param directory The directory.
 * @param command The command.
 * @param inputs The values of its inputs, when already typed.
 */
export function startDirectoryCommand (projectSlug: string, directory: DirectoryDefinition, command: DirectoryExtra, inputs?: CommandInputValue[]): void {
  const main = directory.defaultAction?.shortcut
  const primarySlug = configStore.getDirectoryStreamPrimary(projectSlug, directory.slug)
  const primary = configStore.commandStreams.value.find(stream => stream.slug === primarySlug)
  if (main?.type === 'command' && main.slug === command.slug && (!primary || primary.command === command.slug)) {
    startDefaultCommand(projectSlug, directory, inputs)
    return
  }
  runDirectoryCommand(projectSlug, directory.slug, command, { inputs, redirect: false })
}

/**
 * Finds the latest terminal of a command of a directory, running or not: its main terminal whoever started
 * it, else one started from the interface, the other terminals of agents and of commands running in the
 * background being left out.
 * @param projectSlug The slug of the project.
 * @param directorySlug The slug of the directory.
 * @param commandSlug The slug of the command.
 * @returns Its terminal, null when it has none.
 */
export function latestCommandStream (projectSlug: string, directorySlug: string, commandSlug: string): CommandStreamStore | null {
  return configStore.commandStreams.value
    .filter(stream => stream.projectSlug === projectSlug && stream.directorySlug === directorySlug && stream.command === commandSlug
      && (stream.primary || (stream.origin === null && stream.tag === null)))
    .at(-1) ?? null
}

/**
 * Starts a command from its start button and shows its page: again in its latest terminal when it has one,
 * else at once when it has no input, else asking its inputs on its page with `form: page`, in a dialog otherwise.
 * @param projectSlug The slug of the project.
 * @param directory The directory.
 * @param command The command.
 */
export function startCommandFromButton (projectSlug: string, directory: DirectoryDefinition, command: DirectoryExtra): void {
  const stream = latestCommandStream(projectSlug, directory.slug, command.slug)
  if (stream) {
    wsStore.updateCommandStream(stream.slug, 'start')
  } else if (command.form !== 'page' || commandInputs(command.args).length === 0) {
    startDirectoryCommand(projectSlug, directory, command)
  }
  void router.push(directoryCommandRoute(projectSlug, directory.slug, command.slug))
}

/**
 * Starts the commands of a section declared with `startWithSection`, the main command of a directory as
 * its main command, each one only when it does not run already.
 * @param project The section.
 */
export function startSection (project: ProjectDefinition): void {
  const running = configStore.commandStreams.value.filter(stream => stream.projectSlug === project.slug && stream.status === 'RUNNING')
  for (const directory of Object.values(project.directories)) {
    const mainCommand = directory.defaultAction?.shortcut.type === 'command' ? directory.defaultAction.shortcut.slug : null
    for (const command of Object.values(directory.extras).filter(extra => extra.startWithSection)) {
      const directoryStreams = running.filter(stream => stream.directorySlug === directory.slug)
      if (command.slug === mainCommand) {
        if (!directoryStreams.some(stream => stream.primary)) {
          startDefaultCommand(project.slug, directory)
        }
      } else if (!directoryStreams.some(stream => !stream.primary && stream.command === command.slug)) {
        runDirectoryCommand(project.slug, directory.slug, command, { redirect: false, automatic: true })
      }
    }
  }
}

/**
 * Stops every running command of a section.
 * @param projectSlug The slug of the section.
 */
export function stopSection (projectSlug: string): void {
  for (const stream of configStore.commandStreams.value) {
    if (stream.projectSlug === projectSlug && stream.status === 'RUNNING') {
      wsStore.updateCommandStream(stream.slug, 'stop')
    }
  }
}

/**
 * Closes every terminal of a section that does not run.
 * @param projectSlug The slug of the section.
 */
export function closeSection (projectSlug: string): void {
  for (const stream of configStore.commandStreams.value) {
    if (stream.projectSlug === projectSlug && stream.status !== 'RUNNING') {
      wsStore.updateCommandStream(stream.slug, 'close')
    }
  }
}

/**
 * Starts the default command of a directory, again with the same values when it already ran; the
 * values of its inputs are those given, else its default ones when they are enough, else asked in a dialog.
 * @param projectSlug The slug of the project.
 * @param directory The directory.
 * @param inputs The values of its inputs, when already typed.
 */
export function startDefaultCommand (
  projectSlug: string,
  directory: Pick<DirectoryDefinition, 'slug' | 'name' | 'args' | 'env' | 'killSignal' | 'notifications' | 'defaultAction' | 'extras'>,
  inputs?: CommandInputValue[]
): void {
  const streamSlug = configStore.getDirectoryStreamPrimary(projectSlug, directory.slug)
  if (streamSlug) {
    wsStore.updateCommandStream(streamSlug, 'start')
    return
  }

  const args = directory.args
  if (!args) {
    return
  }
  const action = directory.defaultAction?.shortcut
  const command = action?.type === 'command' ? directory.extras[action.slug] : undefined
  const start = (values: CommandInputValue[]): void =>
    wsStore.newCommandStream(projectSlug, directory.slug, true, expandCommandArgs(args, values), directory.env, directory.killSignal, directory.notifications, directory.name, {
      command: command?.slug,
      inputs: values
    })
  if (inputs) {
    start(inputs)
  } else if (command) {
    withInputs(command, false, start)
  } else {
    start([])
  }
}
