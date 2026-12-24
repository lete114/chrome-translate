export interface TrustedHtmlPolicyLike {
  createHTML: (html: string) => string
}

export interface TrustedTypesLike {
  createPolicy: (name: string, rules: { createHTML: (html: string) => string }) => TrustedHtmlPolicyLike
}

function getGlobalTrustedTypes(): TrustedTypesLike | undefined {
  return (globalThis as unknown as { trustedTypes?: TrustedTypesLike }).trustedTypes
}

export function createTrustedHtmlConverter(
  trustedTypes: TrustedTypesLike | null | undefined = getGlobalTrustedTypes(),
): (html: string) => string {
  if (!trustedTypes || typeof trustedTypes.createPolicy !== 'function') {
    return html => html
  }

  const rules = { createHTML: (html: string) => html }
  let policy: TrustedHtmlPolicyLike | null = null
  try {
    policy = trustedTypes.createPolicy('chrome-translate', rules)
  }
  catch {
    try {
      policy = trustedTypes.createPolicy(
        `chrome-translate-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        rules,
      )
    }
    catch {
      policy = null
    }
  }

  if (!policy) {
    return html => html
  }
  return (html: string) => policy!.createHTML(html) as string
}

export const trustedHTML = createTrustedHtmlConverter()
