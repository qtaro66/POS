CREATE TABLE public.manual_drawer_audits (
    branch_id text NOT NULL CHECK (btrim(branch_id) <> ''),
    audit_id text NOT NULL CHECK (btrim(audit_id) <> ''),
    content_json text NOT NULL CHECK (json_typeof(content_json::json) = 'object'),
    content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9A-F]{64}$'),
    received_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (branch_id,audit_id)
);
CREATE FUNCTION public.reject_manual_drawer_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Manual drawer audits are immutable';
END;
$$;
CREATE TRIGGER manual_drawer_audits_immutable BEFORE UPDATE OR DELETE ON public.manual_drawer_audits
    FOR EACH ROW EXECUTE FUNCTION public.reject_manual_drawer_audit_mutation();
INSERT INTO public.central_schema_migrations (version,name) VALUES (4,'0004_manual_drawer_audits');
