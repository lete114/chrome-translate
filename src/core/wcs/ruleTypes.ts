export type WcsRuleType = 'match' | 'exclude'

export function getRuleType(rule: { type?: unknown }): WcsRuleType {
  return rule.type === 'exclude' ? 'exclude' : 'match'
}
