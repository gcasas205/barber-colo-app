-- Spec 006, T5: reloj de cada minuto (RF-19, RF-24, RF-46). Único job del reloj: la 007 y la 008 solo suman pasos
-- en src/server/tick.ts (plan §4). Supabase Cron llama a POST <app_url>/api/cron/tick con la cabecera
-- x-cron-secret. Los dos secretos los carga una persona en Vault (T10): `app_url` y `cron_secret`. Sin ellos
-- (base local, proyecto recién creado) el job corre pero no llama a nada.
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'avisos-tic',
  '* * * * *',
  $$
  select net.http_post(
    url := rtrim(s.app_url, '/') || '/api/cron/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', s.cron_secret),
    timeout_milliseconds := 10000
  )
  from (
    select
      (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') as app_url,
      (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret') as cron_secret
  ) s
  where s.app_url is not null and s.cron_secret is not null;
  $$
);
