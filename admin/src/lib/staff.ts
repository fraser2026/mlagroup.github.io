export type StaffRole = 'director' | 'ops_support' | 'regulatory_analyst'

export function staffRoleLabel(role: string | null | undefined) {
  switch (role) {
    case 'director':
      return 'Director'
    case 'ops_support':
      return 'Ops support'
    case 'regulatory_analyst':
      return 'Regulatory analyst'
    case 'founder':
      // Legacy value; migrated to director.
      return 'Director'
    default:
      return role ? role.replace(/_/g, ' ') : 'No staff role'
  }
}

export function auditActionLabel(action: string) {
  switch (action) {
    case 'posture_request_approved':
      return 'Approved prompt capture request'
    case 'posture_request_declined':
      return 'Declined prompt capture request'
    case 'prompt_capture_enabled':
      return 'Switched on prompt capture'
    case 'prompt_capture_disabled':
      return 'Switched off prompt capture'
    case 'prompt_capture_retention_changed':
      return 'Changed prompt capture retention'
    case 'staff_role_assigned':
      return 'Assigned staff role'
    case 'staff_role_revoked':
      return 'Revoked staff role'
    default:
      return action.replace(/_/g, ' ')
  }
}
