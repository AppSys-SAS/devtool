import type { ForgeAction, ForgeCodeTarget, ForgeHideReason, ForgeItemDetail, ForgeKind, ForgePipelineAction, ForgePipelineOperation, ForgeReviewEvent } from '@appsys-sas/devtool-shared'
import { ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGithub, restApi, restInit } from './api.js'

/** The method of a merge of GitHub, by the way of merging of the devtool. */
const MERGE_METHODS = { merge: 'MERGE', squash: 'SQUASH', rebase: 'REBASE' }

/** The classifier GitHub hides a comment with, by the reason of the devtool. */
const HIDE_CLASSIFIERS: Record<ForgeHideReason, string> = {
  spam: 'SPAM',
  abuse: 'ABUSE',
  offTopic: 'OFF_TOPIC',
  outdated: 'OUTDATED',
  duplicate: 'DUPLICATE',
  resolved: 'RESOLVED',
  lowQuality: 'LOW_QUALITY'
}

/**
 * Runs a mutation of the GraphQL API of GitHub.
 * @param repository The repository.
 * @param token The access token.
 * @param name The mutation, its input type named after it.
 * @param input Its input.
 * @param fields What the mutation gives back that is read, its client identifier by default.
 * @param missing Whether an object GitHub cannot find is taken as done, as for a deletion of something gone already.
 * @returns What the mutation gave back.
 * @throws {ForgeError} When GitHub refuses the mutation or fails.
 */
async function mutate<T = unknown> (repository: ForgeRepository, token: string | null, name: string, input: Record<string, unknown>, fields = 'clientMutationId', missing = false): Promise<T> {
  const type = `${name[0].toUpperCase()}${name.slice(1)}Input`
  const answer = await queryGithub<{ result: T }>(repository, token, `mutation ($input: ${type}!) { result: ${name}(input: $input) { ${fields} } }`, { input }, missing)
  return answer.result
}

/**
 * Finds the review the person has started on a pull request of GitHub and not submitted yet.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the pull request.
 * @returns The identifier of the review, null when none waits.
 */
async function pendingReview (repository: ForgeRepository, token: string | null, number: number): Promise<string | null> {
  const answer = await queryGithub<{ viewer: { login: string }, repository: { pullRequest: { reviews: { nodes: { id: string, author: { login: string } | null }[] } } | null } | null }>(
    repository,
    token,
    'query ($owner: String!, $name: String!, $number: Int!) { viewer { login } repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviews(states: PENDING, first: 20) { nodes { id author { login } } } } } }',
    { number }
  )
  return answer.repository?.pullRequest?.reviews.nodes.find(review => review.author?.login === answer.viewer.login)?.id ?? null
}

/**
 * Adds a comment to the pending review of the person on a pull request of GitHub, the one read with the pull request
 * first, GitHub asked which one waits when it refuses it, starting the review when none waits; a review started for a
 * comment GitHub then refuses is deleted, so that no empty review is left.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the pull request.
 * @param detail The pull request: its node identifier and its head commit.
 * @param commit The commit a review started is on, null for the head of the pull request.
 * @param add Adds the comment to the review whose node identifier it is given.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function addToReview (repository: ForgeRepository, token: string | null, number: number, detail: Pick<ForgeItemDetail, 'id' | 'pullRequest'>, commit: string | null, add: (review: string) => Promise<void>): Promise<void> {
  return onWaitingReview(repository, token, number, detail, async waiting => (waiting ? add(waiting) : startReviewWith(repository, token, detail, commit, add)))
}

/**
 * Does something with the pending review of the person on a pull request of GitHub: the one read with the pull request
 * first, then, when GitHub refuses it, as it may have been submitted or deleted since, the one GitHub tells waits.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the pull request.
 * @param detail The pull request, as read last.
 * @param act What is done, given the node identifier of the review, null when none waits.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function onWaitingReview (repository: ForgeRepository, token: string | null, number: number, detail: Pick<ForgeItemDetail, 'pullRequest'>, act: (review: string | null) => Promise<void>): Promise<void> {
  const kept = detail.pullRequest?.pendingReviewId ?? null
  if (kept) {
    try {
      return await act(kept)
    } catch {
      // The review read with the pull request is no longer the one waiting: GitHub is asked below.
    }
  }
  return act(await pendingReview(repository, token, number))
}

/**
 * Starts a pending review of the person on a pull request of GitHub with a comment, the review deleted when GitHub
 * refuses the comment, so that no empty review is left.
 * @param repository The repository.
 * @param token The access token.
 * @param detail The pull request: its node identifier and its head commit.
 * @param commit The commit the review is on, null for the head of the pull request.
 * @param add Adds the comment to the review whose node identifier it is given.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function startReviewWith (repository: ForgeRepository, token: string | null, detail: Pick<ForgeItemDetail, 'id' | 'pullRequest'>, commit: string | null, add: (review: string) => Promise<void>): Promise<void> {
  const commitOID = commit ?? detail.pullRequest?.head ?? undefined
  const started = (await mutate<{ pullRequestReview: { id: string } }>(repository, token, 'addPullRequestReview', { pullRequestId: detail.id, commitOID }, 'pullRequestReview { id }')).pullRequestReview.id
  try {
    await add(started)
  } catch (error) {
    const refused = error instanceof ForgeError ? error : new ForgeError(0, String(error))
    await mutate(repository, token, 'deletePullRequestReview', { pullRequestReviewId: started }).catch((cleanup: unknown) => {
      throw new ForgeError(refused.status, `${refused.message}; the review started for it could not be deleted: ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`)
    })
    throw refused
  }
}

/**
 * Writes where a comment on lines of a pull request of GitHub goes: the path, the side and the lines.
 * @param target The lines.
 * @returns The thread, as the mutations of GitHub take it.
 */
function threadOf (target: ForgeCodeTarget): Record<string, unknown> {
  const side = target.side === 'new' ? 'RIGHT' : 'LEFT'
  return { path: target.path, line: target.end.line, side, ...(target.start ? { startLine: target.start.line, startSide: side } : {}) }
}

/** The route of the REST API of GitHub acting on a workflow run in each way. */
const RUN_OPERATIONS: Record<ForgePipelineOperation, string> = { retry: 'rerun-failed-jobs', rerun: 'rerun', cancel: 'cancel' }

/**
 * Does something to a workflow run of GitHub or to one of its jobs, or starts a workflow on a branch.
 * @param repository The repository.
 * @param token The access token.
 * @param action What is done.
 * @throws {ForgeError} When GitHub refuses or fails, or cannot do it.
 */
export async function githubPipelineAct (repository: ForgeRepository, token: string | null, action: ForgePipelineAction): Promise<void> {
  const actions = `${restApi(repository)}/actions`
  const init = restInit(token)
  if (action.type === 'pipeline') {
    await requestJson('GitHub', `${actions}/runs/${encodeURIComponent(action.pipelineId)}/${RUN_OPERATIONS[action.operation]}`, { ...init, method: 'POST' })
    return
  }
  if (action.type === 'job') {
    if (action.operation !== 'retry') {
      throw new ForgeError(400, `GitHub cannot ${action.operation} a job alone`)
    }
    await requestJson('GitHub', `${actions}/jobs/${encodeURIComponent(action.jobId)}/rerun`, { ...init, method: 'POST' })
    return
  }
  if (action.workflow === null) {
    throw new ForgeError(400, 'GitHub runs a workflow, not a branch: choose the workflow')
  }
  await requestJson('GitHub', `${actions}/workflows/${encodeURIComponent(action.workflow)}/dispatches`, {
    ...init,
    method: 'POST',
    headers: { ...init.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: action.branch, inputs: action.inputs })
  })
}

/** The event of GitHub ending a review in each way. */
const REVIEW_EVENTS: Record<ForgeReviewEvent, string> = { comment: 'COMMENT', approve: 'APPROVE', requestChanges: 'REQUEST_CHANGES' }

/**
 * Changes the title, labels, assignees or milestone of a pull request or an issue of GitHub, both being issues for its
 * REST API.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the item.
 * @param changes What changes, in the words of the REST API of GitHub.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function patchIssue (repository: ForgeRepository, token: string | null, number: number, changes: Record<string, unknown>): Promise<void> {
  const init = restInit(token)
  await requestJson('GitHub', `${restApi(repository)}/issues/${number}`, { ...init, method: 'PATCH', headers: { ...init.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(changes) })
}

/**
 * Finds a milestone of a repository of GitHub by its title.
 * @param repository The repository.
 * @param token The access token.
 * @param title The title of the milestone.
 * @returns Its number.
 * @throws {ForgeError} When the repository holds no milestone of that title, or when GitHub refuses or fails.
 */
async function milestoneNumber (repository: ForgeRepository, token: string | null, title: string): Promise<number> {
  const milestones = await requestJson<{ number: number, title: string }[]>('GitHub', `${restApi(repository)}/milestones?state=all&per_page=100`, restInit(token))
  const milestone = milestones.find(entry => entry.title === title)
  if (!milestone) {
    throw new ForgeError(404, `GitHub: no milestone ${title}`)
  }
  return milestone.number
}

/**
 * Reads the description of a pull request or an issue of GitHub as it stands now, the node of the branch of a pull
 * request, and whether the repository deletes that branch by itself once merged.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What the item is.
 * @param number Its number.
 * @returns Its description, in Markdown, the identifier of the branch of a pull request, null for an issue or a
 * branch gone, and whether the repository deletes merged branches.
 */
async function currentItem (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number): Promise<{ body: string, headRef: string | null, deletedOnMerge: boolean }> {
  const field = kind === 'pullRequests' ? 'pullRequest(number: $number) { body headRef { id } }' : 'issue(number: $number) { body }'
  const answer = await queryGithub<{ repository: { deleteBranchOnMerge: boolean, item: { body: string, headRef?: { id: string } | null } | null } | null }>(repository, token, `query ($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { deleteBranchOnMerge item: ${field} } }`, { number })
  return { body: answer.repository?.item?.body ?? '', headRef: answer.repository?.item?.headRef?.id ?? null, deletedOnMerge: answer.repository?.deleteBranchOnMerge === true }
}

/**
 * Checks that a comment of GitHub still holds the text a new one replaces.
 * @param repository The repository.
 * @param token The access token.
 * @param id The identifier of the comment: of an item, of a review, or a review itself.
 * @param base The text replaced, in Markdown.
 * @throws {ForgeError} When the comment holds another text, or when GitHub refuses or fails.
 */
async function expectNote (repository: ForgeRepository, token: string | null, id: string, base: string): Promise<void> {
  const answer = await queryGithub<{ node: { body?: string } | null }>(repository, token, 'query ($id: ID!) { node(id: $id) { ... on Comment { body } } }', { id })
  if (answer.node?.body !== base) {
    throw new ForgeError(409, 'GitHub: the comment changed since it was read, edit it again from its new text')
  }
}

/**
 * Does something to a pull request or an issue of GitHub, or to one of its comments, discussions or checks.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What the item is.
 * @param number Its number.
 * @param detail What its page shows: its identifier and its last commit.
 * @param action What is done.
 * @throws {ForgeError} When GitHub refuses or fails, when the description or the comment edited changed since it was
 * read, or for what GitHub does not allow: taking an approval back, an internal comment, cancelling checks.
 */
export async function githubAct (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, detail: Pick<ForgeItemDetail, 'id' | 'pullRequest'>, action: ForgeAction): Promise<void> {
  const pullRequests = kind === 'pullRequests'
  switch (action.type) {
    case 'comment':
      if (action.internal) {
        throw new ForgeError(400, 'GitHub has no internal comments')
      }
      if (!action.discussionId) {
        if (action.pending || action.thread) {
          throw new ForgeError(400, 'GitHub adds threads and review comments only on the code')
        }
        return mutate(repository, token, 'addComment', { subjectId: detail.id, body: action.body })
      }
      if (action.pending && action.resolve !== null) {
        throw new ForgeError(400, 'GitHub resolves or reopens a thread only with a reply sent now')
      }
      if (action.pending) {
        await addToReview(repository, token, number, detail, null, review => mutate(repository, token, 'addPullRequestReviewThreadReply', { pullRequestReviewThreadId: action.discussionId, body: action.body, pullRequestReviewId: review }))
      } else {
        await mutate(repository, token, 'addPullRequestReviewThreadReply', { pullRequestReviewThreadId: action.discussionId, body: action.body })
      }
      if (action.resolve !== null) {
        await mutate(repository, token, action.resolve ? 'resolveReviewThread' : 'unresolveReviewThread', { threadId: action.discussionId })
      }
      return
    case 'editNote':
      await expectNote(repository, token, action.noteId, action.base)
      if (action.noteId.startsWith('PRRC_')) {
        return mutate(repository, token, 'updatePullRequestReviewComment', { pullRequestReviewCommentId: action.noteId, body: action.body })
      }
      if (action.noteId.startsWith('PRR_')) {
        return mutate(repository, token, 'updatePullRequestReview', { pullRequestReviewId: action.noteId, body: action.body })
      }
      return mutate(repository, token, 'updateIssueComment', { id: action.noteId, body: action.body })
    case 'deleteNote':
      if (action.noteId.startsWith('PRR_')) {
        throw new ForgeError(400, 'GitHub keeps a review once submitted')
      }
      return mutate(repository, token, action.noteId.startsWith('PRRC_') ? 'deletePullRequestReviewComment' : 'deleteIssueComment', { id: action.noteId }, undefined, true)
    case 'hideNote':
      return mutate(repository, token, 'minimizeComment', { subjectId: action.noteId, classifier: HIDE_CLASSIFIERS[action.reason] })
    case 'unhideNote':
      return mutate(repository, token, 'unminimizeComment', { subjectId: action.noteId })
    case 'resolve':
      return mutate(repository, token, action.resolved ? 'resolveReviewThread' : 'unresolveReviewThread', { threadId: action.discussionId })
    case 'resolveWithIssue':
      throw new ForgeError(400, 'GitHub cannot resolve a thread with a new issue')
    case 'react':
      return mutate(repository, token, action.add ? 'addReaction' : 'removeReaction', { subjectId: action.subjectId, content: action.name })
    case 'approve':
      if (!action.approved) {
        throw new ForgeError(400, 'GitHub cannot take an approval back: dismiss the review instead')
      }
      return mutate(repository, token, 'addPullRequestReview', { pullRequestId: detail.id, event: 'APPROVE' })
    case 'requestChanges':
      return mutate(repository, token, 'addPullRequestReview', { pullRequestId: detail.id, event: 'REQUEST_CHANGES', body: action.body })
    case 'merge': {
      const head = action.head ?? detail.pullRequest?.head ?? undefined
      const written = action.method === 'squash' ? action.squashMessage : action.method === 'merge' ? action.message : null
      const [headline, ...body] = (written ?? '').split('\n')
      const message = headline.trim() ? { commitHeadline: headline.trim(), commitBody: body.join('\n').trim() } : {}
      if (action.auto) {
        return mutate(repository, token, 'enablePullRequestAutoMerge', { pullRequestId: detail.id, mergeMethod: MERGE_METHODS[action.method], expectedHeadOid: head, ...message })
      }
      if (action.queue) {
        return mutate(repository, token, 'enqueuePullRequest', { pullRequestId: detail.id, expectedHeadOid: head })
      }
      const { headRef, deletedOnMerge } = await currentItem(repository, token, kind, number)
      await mutate(repository, token, 'mergePullRequest', { pullRequestId: detail.id, mergeMethod: MERGE_METHODS[action.method], expectedHeadOid: head, ...message })
      if (action.deleteBranch && headRef && !deletedOnMerge) {
        await mutate(repository, token, 'deleteRef', { refId: headRef }).catch((error: unknown) => {
          throw new ForgeError(error instanceof ForgeError ? error.status : 0, `GitHub merged it but kept its branch: ${error instanceof Error ? error.message : String(error)}`)
        })
      }
      return
    }
    case 'subscribe':
      return mutate(repository, token, 'updateSubscription', { subscribableId: detail.id, state: action.subscribed ? 'SUBSCRIBED' : 'UNSUBSCRIBED' })
    case 'lock':
      return mutate(repository, token, action.locked ? 'lockLockable' : 'unlockLockable', { lockableId: detail.id })
    case 'todo':
      throw new ForgeError(400, 'GitHub keeps no to-do items')
    case 'time':
      throw new ForgeError(400, 'GitHub does not track time')
    case 'codeComment': {
      const thread = { ...threadOf(action.target), body: action.body }
      if (!action.pending) {
        return mutate(repository, token, 'addPullRequestReview', { pullRequestId: detail.id, commitOID: action.target.commit ?? detail.pullRequest?.head ?? undefined, event: 'COMMENT', threads: [thread] })
      }
      return addToReview(repository, token, number, detail, action.target.commit, review => mutate(repository, token, 'addPullRequestReviewThread', { pullRequestReviewId: review, ...thread }))
    }
    case 'fileComment': {
      if (action.pending) {
        return addToReview(repository, token, number, detail, null, review => mutate(repository, token, 'addPullRequestReviewThread', { pullRequestReviewId: review, path: action.path, subjectType: 'FILE', body: action.body }))
      }
      const head = detail.pullRequest?.head
      if (!head) {
        throw new ForgeError(409, 'GitHub: the last commit of the pull request is unknown, read it again')
      }
      const init = restInit(token)
      await requestJson('GitHub', `${restApi(repository)}/pulls/${number}/comments`, {
        ...init,
        method: 'POST',
        headers: { ...init.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: action.body, commit_id: head, path: action.path, subject_type: 'file' })
      })
      return
    }
    case 'submitReview': {
      const body = action.body.trim() ? { body: action.body } : {}
      return onWaitingReview(repository, token, number, detail, async review => (review
        ? mutate(repository, token, 'submitPullRequestReview', { pullRequestReviewId: review, event: REVIEW_EVENTS[action.event], ...body })
        : mutate(repository, token, 'addPullRequestReview', { pullRequestId: detail.id, event: REVIEW_EVENTS[action.event], ...body })))
    }
    case 'discardReview':
      return onWaitingReview(repository, token, number, detail, async review => (review ? mutate(repository, token, 'deletePullRequestReview', { pullRequestReviewId: review }, undefined, true) : undefined))
    case 'updateBranch':
      return mutate(repository, token, 'updatePullRequestBranch', { pullRequestId: detail.id, expectedHeadOid: detail.pullRequest?.head ?? undefined, updateMethod: action.rebase ? 'REBASE' : 'MERGE' })
    case 'cancelAutoMerge':
      return mutate(repository, token, 'disablePullRequestAutoMerge', { pullRequestId: detail.id })
    case 'dequeue':
      return mutate(repository, token, 'dequeuePullRequest', { id: detail.id })
    case 'title':
      return patchIssue(repository, token, number, { title: action.title })
    case 'base':
      if (!pullRequests) {
        throw new ForgeError(400, 'GitHub: only a pull request has a base branch')
      }
      return mutate(repository, token, 'updatePullRequest', { pullRequestId: detail.id, baseRefName: action.branch })
    case 'linkItems':
    case 'unlinkItem':
      throw new ForgeError(400, 'GitHub links issues to a pull request from its own page or with a closing keyword in the description')
    case 'labels':
      return patchIssue(repository, token, number, { labels: action.labels })
    case 'assignees':
      return patchIssue(repository, token, number, { assignees: action.usernames })
    case 'milestone':
      return patchIssue(repository, token, number, { milestone: action.title === null ? null : await milestoneNumber(repository, token, action.title) })
    case 'reviewers':
      if (action.add.length) {
        await mutate(repository, token, 'requestReviewsByLogin', { pullRequestId: detail.id, userLogins: action.add, union: true })
      }
      if (action.remove.length) {
        const init = restInit(token)
        await requestJson('GitHub', `${restApi(repository)}/pulls/${number}/requested_reviewers`, { ...init, method: 'DELETE', headers: { ...init.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ reviewers: action.remove }) })
      }
      return
    case 'rerequestReview':
      return mutate(repository, token, 'requestReviewsByLogin', { pullRequestId: detail.id, userLogins: [action.username], union: true })
    case 'draft':
      return mutate(repository, token, action.draft ? 'convertPullRequestToDraft' : 'markPullRequestReadyForReview', { pullRequestId: detail.id })
    case 'applySuggestions':
      throw new ForgeError(400, 'GitHub applies a suggestion only from its own page')
    case 'viewFile':
      return mutate(repository, token, action.viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed', { pullRequestId: detail.id, path: action.path })
    case 'editPending':
      await expectNote(repository, token, action.id, action.base)
      return mutate(repository, token, 'updatePullRequestReviewComment', { pullRequestReviewCommentId: action.id, body: action.body })
    case 'deletePending':
      return mutate(repository, token, 'deletePullRequestReviewComment', { id: action.id }, undefined, true)
    case 'state':
      return pullRequests
        ? mutate(repository, token, action.open ? 'reopenPullRequest' : 'closePullRequest', { pullRequestId: detail.id })
        : mutate(repository, token, action.open ? 'reopenIssue' : 'closeIssue', { issueId: detail.id })
    case 'description': {
      if ((await currentItem(repository, token, kind, number)).body !== action.base) {
        throw new ForgeError(409, 'GitHub: the description changed since it was read, edit it again from its new text')
      }
      return mutate(repository, token, pullRequests ? 'updatePullRequest' : 'updateIssue', pullRequests ? { pullRequestId: detail.id, body: action.body } : { id: detail.id, body: action.body })
    }
    case 'job':
    case 'pipeline':
      return githubPipelineAct(repository, token, action)
    case 'runPipeline':
      throw new ForgeError(400, 'GitHub runs the workflows of a pull request only when its branch changes')
    case 'cherryPick':
      throw new ForgeError(400, 'GitHub cannot pick the changes of a pull request onto another branch')
    case 'revert': {
      const request = action.newRequest
      if (!request) {
        throw new ForgeError(400, 'GitHub reverts a pull request only through a new pull request')
      }
      return mutate(repository, token, 'revertPullRequest', { pullRequestId: detail.id, draft: request.draft, ...(request.title.trim() ? { title: request.title.trim() } : {}) })
    }
    case 'sourceBranch': {
      const init = restInit(token)
      const { head, base } = await requestJson<{ head: { ref: string, sha: string, repo: { full_name: string } | null }, base: { repo: { full_name: string } } }>('GitHub', `${restApi(repository)}/pulls/${number}`, init)
      if (head.repo?.full_name !== base.repo.full_name) {
        throw new ForgeError(400, 'GitHub: the head branch belongs to a fork, which the devtool neither deletes nor restores')
      }
      await (action.exists
        ? requestJson('GitHub', `${restApi(repository)}/git/refs`, { ...init, method: 'POST', headers: { ...init.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: `refs/heads/${head.ref}`, sha: head.sha }) })
        : requestJson('GitHub', `${restApi(repository)}/git/refs/heads/${head.ref.split('/').map(encodeURIComponent).join('/')}`, { ...init, method: 'DELETE' }))
      return
    }
  }
  const unknown: never = action
  throw new ForgeError(400, `GitHub: no such action ${String((unknown as { type?: unknown }).type)}`)
}
