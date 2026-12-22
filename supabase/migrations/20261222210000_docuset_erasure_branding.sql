-- L'eliminazione di un account cancella anche le immagini dei moduli (bucket pubblico branding,
-- nato dopo docuset_account_erasure). Stesse firme: i permessi restano quelli già assegnati.
-- Prima va pubblicata la funzione edge account-erasure, che riceve l'elenco files.branding.

-- Cosa verrebbe cancellato, per la conferma nella pagina.
create or replace function private.admin_erasure_preview(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'produzioni', coalesce(jsonb_array_length(s.data -> 'productions'), 0),
    'persone', coalesce(jsonb_array_length(s.data -> 'people'), 0),
    'template', coalesce(jsonb_array_length(s.data -> 'templates'), 0),
    'moduli', (select count(*) from public.form_links l where l.owner_id = p_user),
    'risposte', (select count(*) from public.form_submissions f where f.owner_id = p_user),
    'file', (select count(*) from storage.objects o
             where (o.bucket_id in ('templates', 'branding') and (storage.foldername(o.name))[1] = p_user::text)
                or (o.bucket_id = 'submissions' and (storage.foldername(o.name))[1] in (select token from public.form_links where owner_id = p_user))),
    'stato', (select e.status from private.account_erasures e where e.user_id = p_user)
  )
  from (select p_user as id) u
  left join public.app_state s on s.owner_id = u.id;
$$;

create or replace function private.admin_erase_account(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_secret text;
  v_files jsonb;
begin
  select email into v_email from auth.users where id = p_user;
  if v_email is null then
    if exists (select 1 from private.account_erasures where user_id = p_user and status = 'done') then
      return jsonb_build_object('status', 'gia_eliminato');
    end if;
    raise exception 'Account non trovato.';
  end if;

  select jsonb_build_object(
    'templates', coalesce(jsonb_agg(o.name) filter (where o.bucket_id = 'templates'), '[]'::jsonb),
    'submissions', coalesce(jsonb_agg(o.name) filter (where o.bucket_id = 'submissions'), '[]'::jsonb),
    'branding', coalesce(jsonb_agg(o.name) filter (where o.bucket_id = 'branding'), '[]'::jsonb))
  into v_files
  from storage.objects o
  where (o.bucket_id in ('templates', 'branding') and (storage.foldername(o.name))[1] = p_user::text)
     or (o.bucket_id = 'submissions' and (storage.foldername(o.name))[1] in (select token from public.form_links where owner_id = p_user));

  insert into private.account_erasures (user_id, email) values (p_user, v_email)
  on conflict (user_id) do update set status = 'queued', error = null, requested_at = now(), done_at = null;

  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'docuset_erasure_secret';
  perform net.http_post(
    url := 'https://fejuenyrxagnwjxzawtn.supabase.co/functions/v1/account-erasure',
    body := jsonb_build_object('user_id', p_user, 'files', v_files),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 20000);
  return jsonb_build_object('status', 'in_coda');
end $$;
