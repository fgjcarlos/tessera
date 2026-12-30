import { t } from './i18n.js';

/** Why a control is locked for this browser (#478): `roles` as `init.locks` has them; none = nobody may use it. */
export const needs = (roles) =>
  roles.length ? t('You need the role {role}', { role: roles.join(', ') }) : t('Locked for everyone');
