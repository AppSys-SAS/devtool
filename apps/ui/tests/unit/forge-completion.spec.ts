import { describe, expect, it } from 'vitest'
import { commandCompletions, completionQuery } from '@/lib/forge-completion'

describe('the slash commands of a text', () => {
  it('starts a command of GitHub at the start of a line only', () => {
    expect(completionQuery('Hello\n/ta', 9, 'github')).toEqual({ kind: 'commands', search: 'ta', start: 6 })
    expect(completionQuery('Hello /ta', 9, 'github')).toBeNull()
  })

  it('offers the blocks and saved replies of GitHub, a block marking where the caret goes', () => {
    expect(commandCompletions('', 'issues', 'github').map(command => command.label)).toEqual(['/code', '/details', '/saved-replies', '/table'])
    expect(commandCompletions('co', 'issues', 'github')).toEqual([{ text: '```\n{}\n```', label: '/code', detail: 'Insert a code block', block: true, action: undefined }])
    expect(commandCompletions('saved', 'pullRequests', 'github')).toEqual([{ text: '', label: '/saved-replies', detail: 'Insert a saved reply', block: false, action: 'savedReplies' }])
  })

  it('offers the quick actions of GitLab for the kind of the item', () => {
    expect(commandCompletions('appr', 'pullRequests', 'gitlab').map(command => command.text)).toEqual(['/approve '])
    expect(commandCompletions('appr', 'issues', 'gitlab')).toEqual([])
  })
})
