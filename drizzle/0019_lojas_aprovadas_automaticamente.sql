-- Lojas nascem aprovadas automaticamente (decisão do Eduardo em 2026-12-11):
-- libera as lojas que estavam aguardando aprovação manual.
-- Lojas suspensas ou recusadas pelo administrador continuam bloqueadas.
UPDATE `stores` SET `approval_status` = 'aprovada', `approval_reason` = '' WHERE `approval_status` = 'aguardando';
