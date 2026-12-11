import type { CustomFieldValues, GroupRule } from '@enviro/shared';

export interface RuleSubject {
  role: string;
  employmentType: string | null;
  customFields: CustomFieldValues;
}

function matchOne(u: RuleSubject, rule: GroupRule): boolean {
  if (rule.field === 'role') return rule.values.includes(u.role as never);
  if (rule.field === 'employmentType') return u.employmentType !== null && rule.values.includes(u.employmentType as never);
  const key = rule.field.slice('custom:'.length);
  const v = u.customFields[key];
  switch (rule.op) {
    case 'isYes':
      return v === true;
    case 'isNo':
      return v === false;
    case 'isSet':
      return v !== undefined && v !== null && v !== '';
    case 'equals':
      return v !== undefined && v !== null && String(v) === (rule.values[0] ?? '');
    case 'in':
      return v !== undefined && v !== null && rule.values.includes(String(v));
    default:
      return false;
  }
}

/** True when the person matches every rule. A group with no rules matches nobody automatically. */
export function matchesRules(u: RuleSubject, rules: GroupRule[]): boolean {
  return rules.length > 0 && rules.every((r) => matchOne(u, r));
}
