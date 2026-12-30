const STAFF = ['customers:read', 'accounts:read', 'transactions:read'];
const ROLE_PERMISSIONS = {
  super_admin: STAFF,
  manager: STAFF,
  teller: STAFF,
  customer: ['portal:accounts', 'portal:transfer', 'portal:profile'],
};

const permissionsFor = (role) => ROLE_PERMISSIONS[role] || [];
const hasPermission = (user, perm) => permissionsFor(user.role).includes(perm);

module.exports = { permissionsFor, hasPermission };
