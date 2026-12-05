/**
 * Phase 111-07 (APW-15): the access mode of a sota Enterprise app, as
 * get-status and deploy print it.
 *
 * Source: GET /v1/projects/{id} `enterprise_access {mode, password_set}`,
 * present only for a project of an Enterprise account while the platform has
 * password protection switched on (APP_PASSWORD_ENABLED). Read only: MCP
 * never sets or reads a password, because it would be typed into or shown in
 * a chat transcript (111-CONTEXT P11). The owner or an admin manages it in
 * the dashboard (the app's Access tab).
 */

/** GET /v1/projects/{id} `enterprise_access`. */
export interface EnterpriseAccess {
  /** sso | password | sso_and_password */
  mode: string;
  password_set: boolean;
}

/** The dashboard's names of the three modes. */
export const ACCESS_MODE_TEXT: Readonly<Record<string, string>> = {
  sso: 'company sign-in',
  password: 'password',
  sso_and_password: 'company sign-in or password',
};

const PASSWORD_NOTE =
  ' (one shared password: visitors who give it reach the app with X-Sota-Access-Method: password and no person headers; the owner or an admin changes it in the sota dashboard, the app\'s Access tab; MCP cannot set or read the password)';

/**
 * "Access: …" for a project read that carries enterprise_access, or "" when it
 * does not (an ordinary project, the switch off, or an older API).
 */
export function accessLine(project: { enterprise_access?: EnterpriseAccess | null } | null | undefined): string {
  const access = project?.enterprise_access;
  if (!access || typeof access.mode !== 'string' || access.mode === '') return '';
  const name = ACCESS_MODE_TEXT[access.mode] ?? access.mode;
  const withPassword = access.mode === 'password' || access.mode === 'sso_and_password';
  return `Access: ${name}${withPassword ? PASSWORD_NOTE : ''}`;
}
