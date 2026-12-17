import { ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'

/**
 * Sends a GraphQL query to GitHub, or to GitHub Enterprise Server.
 * @param repository The repository, `<owner>/<name>`.
 * @param token The access token.
 * @param query The query, taking `$owner` and `$name` when it reads the repository.
 * @param variables Its other variables.
 * @param missing Whether an object GitHub cannot find is read as null rather than refused.
 * @returns What the query reads.
 * @throws {ForgeError} Without token, for a path GitHub does not hold, or when GitHub refuses or fails.
 */
export async function queryGithub<T> (repository: ForgeRepository, token: string | null, query: string, variables: Record<string, unknown> = {}, missing = false): Promise<T> {
  if (!token) {
    throw new ForgeError(401, 'GitHub needs a token')
  }
  const [owner, name, ...rest] = repository.path.split('/')
  if (rest.length) {
    throw new ForgeError(400, `GitHub repositories are <owner>/<name>, not ${repository.path}`)
  }

  const endpoint = repository.host === 'github.com' ? 'https://api.github.com/graphql' : `${new URL(repository.webUrl).origin}/api/graphql`
  const answer = await requestJson<{ data?: T | null, errors?: { message: string, type?: string }[] }>('GitHub', endpoint, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { ...(query.includes('$owner') ? { owner, name } : {}), ...variables } })
  })
  const refused = (answer.errors ?? []).filter(error => !(missing && error.type === 'NOT_FOUND'))
  if (refused.length || !answer.data) {
    throw new ForgeError(200, `GitHub: ${refused.map(error => error.message).join(', ') || 'no answer'}`)
  }
  return answer.data
}

/**
 * Gives the address of a repository in the REST API of GitHub, or of GitHub Enterprise Server.
 * @param repository The repository, `<owner>/<name>`.
 * @returns The address.
 */
export function restApi (repository: ForgeRepository): string {
  return `${repository.host === 'github.com' ? 'https://api.github.com' : `${new URL(repository.webUrl).origin}/api/v3`}/repos/${repository.path}`
}

/**
 * Gives the options of a request to the REST API of GitHub.
 * @param token The access token, null to read as an anonymous person.
 * @param accept The media type asked for.
 * @returns The options.
 */
export function restInit (token: string | null, accept = 'application/vnd.github+json'): RequestInit {
  return { headers: token ? { Accept: accept, Authorization: `Bearer ${token}` } : { Accept: accept } }
}
