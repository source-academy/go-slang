/* eslint-env node */
const bareAtLineStart = /^[\s!*]*(TODO|FIXME)\b(?!\(#\d+\))/
const bareWithColon = /\b(TODO|FIXME):/

module.exports = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require an issue number in TODO and FIXME comments' },
    messages: {
      missingIssue:
        '{{tag}} without an issue number; write it as {{tag}}(#123): ...',
    },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.getSourceCode().getAllComments()) {
          for (const line of comment.value.split('\n')) {
            const match =
              line.match(bareAtLineStart) || line.match(bareWithColon)
            if (match) {
              context.report({
                loc: comment.loc,
                messageId: 'missingIssue',
                data: { tag: match[1] },
              })
              break
            }
          }
        }
      },
    }
  },
}
