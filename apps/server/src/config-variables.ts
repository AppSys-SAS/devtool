import { type DependencyKind, type LoadBalancerAddress, replaceConfigVariables, serviceUrl } from '@appsys-sas/devtool-shared'

/** What the variables of a project, or of a section, stand for in one view of the configuration. */
export interface VariableOwner {
  /** Its folder. */
  dir: string
  /** Its ports, by name. */
  ports: Record<string, number>
  /** The hosts of each of its services, their variables replaced. */
  hosts: Record<string, string[]>
  /** The root of its git repository, its own folder outside git, null when unknown. */
  root: string | null
  /** The branch checked out in its repository, empty when HEAD is detached or outside git, null when unknown. */
  branch: string | null
  /** The repository whose worktrees hold copies of it, its folder shared by every worktree, null when none does. */
  repository: string | null
}

/** One view of the configuration: the folder of each section, or one worktree of their repositories. */
export interface VariableView {
  /** The name of the worktree, null for the folders of the sections themselves. */
  worktree: string | null
  /** The projects, by slug. */
  projects: Record<string, VariableOwner>
  /** How browsers reach the load balancer. */
  loadBalancer: LoadBalancerAddress
}

/** A value a variable takes from a project named by its slug. */
export interface DependencyName {
  /** The slug of the project. */
  project: string
  kind: DependencyKind
  /** The port or service, null for the folder. */
  name: string | null
}

/**
 * Picks the copy of a project giving the value of a variable naming it.
 * @param dependency What the variable takes from the project.
 * @returns The copy, undefined to take the one of the view.
 */
export type DependencyLookup = (dependency: DependencyName) => VariableOwner | undefined

/** A value of a variable, or why it has none. */
type Resolution = { value: string } | { problem: string }

/**
 * Gives the key naming what a variable takes from a project.
 * @param dependency What it takes.
 * @returns `<project>:dir`, `<project>:port:<name>` or `<project>:service:<service>`, unambiguous as no slug holds `:`.
 */
export function dependencyKey (dependency: DependencyName): string {
  return dependency.name === null ? `${dependency.project}:${dependency.kind}` : `${dependency.project}:${dependency.kind}:${dependency.name}`
}

/** The variable giving what `%{ADT:WORKTREE}` gives, a host naming it in a worktree sharing the host of the sections too. */
const SHARED_WORKTREE_VARIABLE = 'WORKTREE_SHARED'
const HOST_INDEX_REGEXP = /^\d+$/
/** The characters a branch name may hold to be inserted, none of them read by a shell nor by a value block. */
const SAFE_BRANCH_REGEXP = /^[A-Za-z0-9._/+-]*$/
/** The characters of value blocks, never inserted, so that a value read from git or the disk never becomes one. */
const VALUE_BLOCK_CHARACTERS = /[{}]/

/**
 * Gives an own entry of a map, never one its prototype gives, such as `constructor`.
 * @param map The map.
 * @param key The key.
 * @returns The entry, undefined when the map has none of its own.
 */
function own<T> (map: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined
}

/**
 * Finds a service of a project named by the parts of a variable, `<project>[:<service>[:<index>]]`.
 * @param view The view of the configuration.
 * @param parts The parts of the variable.
 * @param lookup Picks the copy of the project giving the host, the one of the view when not given.
 * @returns The host, or why there is none.
 */
function resolveHost (view: VariableView, parts: string[], lookup?: DependencyLookup): Resolution {
  const [projectSlug, serviceSlug, index] = parts
  if (!projectSlug || parts.length > 3) {
    return { problem: 'must be <project>[:<service>[:<index>]]' }
  }
  const project = own(view.projects, projectSlug)
  if (!project) {
    return { problem: 'names no project' }
  }
  const services = Object.keys(project.hosts)
  if (serviceSlug === undefined && services.length !== 1) {
    return { problem: `names a project with ${services.length} services, name one: <project>:<service>` }
  }
  const service = serviceSlug ?? services[0]
  if (!own(project.hosts, service)) {
    return { problem: 'names no service of the project' }
  }
  const hosts = own((lookup?.({ project: projectSlug, kind: 'service', name: service }) ?? project).hosts, service)
  if (!hosts) {
    return { problem: 'names no service of the project' }
  }
  if (index !== undefined && !HOST_INDEX_REGEXP.test(index)) {
    return { problem: 'must end with the index of a host, a number' }
  }
  const host = hosts[Number(index ?? 0)] as string | undefined
  return host === undefined ? { problem: `names no host ${index}` } : { value: host }
}

/**
 * Gives the value of a variable of the configuration.
 * @param view The view of the configuration.
 * @param owner The project or section the text belongs to, null for the configuration itself.
 * @param name The name of the variable.
 * @param parts Its parts.
 * @param hosts Whether it may name a host, false in the hosts of the services themselves.
 * @param lookup Picks the copy of a project named giving the value, the one of the view when not given.
 * @returns The value, why there is none, or undefined for a variable it does not know.
 */
function resolveVariable (view: VariableView, owner: VariableOwner | null, name: string, parts: string[], hosts: boolean, lookup?: DependencyLookup): Resolution | undefined {
  const named = (slug: string, kind: DependencyKind, dependency: string | null): VariableOwner | undefined => {
    const project = own(view.projects, slug)
    return project && (lookup?.({ project: slug, kind, name: dependency }) ?? project)
  }
  switch (name) {
    case 'WORKTREE':
    case SHARED_WORKTREE_VARIABLE: {
      if (parts.length > 2) {
        return { problem: 'takes at most a prefix and a suffix' }
      }
      if (!parts.length) {
        return { value: view.worktree ?? '' }
      }
      return { value: view.worktree === null ? '' : `${parts[0]}${view.worktree}${parts[1] ?? ''}` }
    }
    case 'BRANCH':
    case 'ROOT': {
      if (parts.length) {
        return { problem: 'takes no part' }
      }
      const value = name === 'ROOT' ? owner?.root : owner?.branch
      if (value === null || value === undefined) {
        return { problem: 'names nothing here' }
      }
      return name === 'BRANCH' && !SAFE_BRANCH_REGEXP.test(value) ? { problem: 'names a branch holding characters a shell reads, it is left out' } : { value }
    }
    case 'DIR': {
      if (parts.length > 1) {
        return { problem: 'must be %{ADT:DIR} or %{ADT:DIR:<project>}' }
      }
      const dir = parts.length ? named(parts[0], 'dir', null)?.dir : owner?.dir
      return dir === undefined ? { problem: 'names no project' } : { value: dir }
    }
    case 'PORT': {
      if (parts.length < 1 || parts.length > 2) {
        return { problem: 'must be %{ADT:PORT:<name>} or %{ADT:PORT:<project>:<name>}' }
      }
      const project = parts.length === 2 ? named(parts[0], 'port', parts[1]) : owner
      const port = project ? own(project.ports, parts.at(-1)!) : undefined
      return port === undefined ? { problem: project ? 'names no port' : 'names no project' } : { value: String(port) }
    }
    case 'HOST':
    case 'URL': {
      if (!hosts) {
        return { problem: 'cannot name a host in a host' }
      }
      const host = resolveHost(view, parts, lookup)
      return 'value' in host && name === 'URL' ? { value: serviceUrl(host.value, view.loadBalancer) } : host
    }
    default:
      return undefined
  }
}

/**
 * Gives the hosts of the sections themselves that a service of a worktree shares with them: for each host it
 * declares naming `%{ADT:WORKTREE_SHARED}`, the host the same declaration gives in the sections themselves, unless
 * the service already has it.
 * @param declared The hosts the service declares, as written.
 * @param hosts The hosts of the service in the worktree, one per declaration.
 * @param baseHosts The hosts of the service in the sections themselves, one per declaration.
 * @returns The shared hosts, in the order of their declarations.
 */
export function sharedWorktreeHosts (declared: string[], hosts: string[], baseHosts: string[]): string[] {
  const known = new Set(hosts.map(host => host.toLowerCase()))
  return declared.flatMap((text, index) => {
    let shares = false
    replaceConfigVariables(text, name => {
      shares ||= name === SHARED_WORKTREE_VARIABLE
      return undefined
    })
    const host = baseHosts[index] as string | undefined
    if (!shares || host === undefined || known.has(host.toLowerCase())) {
      return []
    }
    known.add(host.toLowerCase())
    return [host]
  })
}

/**
 * Replaces the variables of the configuration in every text of a value, the texts of its lists and maps
 * included, in a single pass: a value replacing a variable is never read again.
 * @param value The value.
 * @param view The view of the configuration.
 * @param owner The project or section the value belongs to, null for the configuration itself.
 * @param problems Receives a line for each variable that has no value.
 * @param hosts Whether variables may name a host, false in the hosts of the services themselves.
 * @param lookup Picks the copy of a project named giving a value, the one of the view when not given.
 * @returns A copy of the value, its variables replaced, those that have no value left as written.
 */
export function expandVariables (value: unknown, view: VariableView, owner: VariableOwner | null, problems: Set<string>, hosts = true, lookup?: DependencyLookup): unknown {
  if (typeof value === 'string') {
    return replaceConfigVariables(value, (name, parts) => {
      const found = resolveVariable(view, owner, name, parts, hosts, lookup)
      const resolution = found && 'value' in found && VALUE_BLOCK_CHARACTERS.test(found.value) ? { problem: 'gives a value holding { or }, which value blocks use, it is left out' } : found
      if (resolution && 'problem' in resolution) {
        problems.add(`%{ADT:${[name, ...parts].join(':')}} ${resolution.problem}`)
        return undefined
      }
      return resolution?.value
    })
  }
  if (Array.isArray(value)) {
    return value.map(item => expandVariables(item, view, owner, problems, hosts, lookup))
  }
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expandVariables(item, view, owner, problems, hosts, lookup)]))
  }
  return value
}
