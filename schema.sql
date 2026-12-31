BEGIN;
CREATE SCHEMA IF NOT EXISTS lab;
CREATE TABLE IF NOT EXISTS lab.mail (
  org text NOT NULL, actor text NOT NULL, message text NOT NULL, subject text NOT NULL,
  summary text NOT NULL, PRIMARY KEY(org,actor,message)
);
CREATE TABLE IF NOT EXISTS lab.task (
  org text NOT NULL, actor text NOT NULL, id uuid PRIMARY KEY, delivery text NOT NULL,
  request text NOT NULL, revision int NOT NULL CHECK (revision>0), thread text NOT NULL,
  message text NOT NULL, state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','done','stopped')),
  result text, executions int NOT NULL DEFAULT 0 CHECK(executions BETWEEN 0 AND 1),
  UNIQUE(org,actor,delivery), UNIQUE(org,actor,request,revision),
  FOREIGN KEY(org,actor,message) REFERENCES lab.mail(org,actor,message)
);
CREATE TABLE IF NOT EXISTS lab.progress (
  org text NOT NULL, actor text NOT NULL, task uuid NOT NULL REFERENCES lab.task(id),
  seq int NOT NULL, state text NOT NULL, PRIMARY KEY(task,seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS scoped_task ON lab.task (org,actor,id);
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='lab.progress'::regclass AND conname='scoped_progress') THEN
   ALTER TABLE lab.progress ADD CONSTRAINT scoped_progress FOREIGN KEY(org,actor,task) REFERENCES lab.task(org,actor,id);
 END IF;
END $$;
-- The queue contains only a random operation ID. This index lets the dispatcher bind a worker session.
CREATE TABLE IF NOT EXISTS lab.routing (id uuid PRIMARY KEY REFERENCES lab.task(id),org text NOT NULL,actor text NOT NULL);
GRANT USAGE ON SCHEMA lab TO lab_app,lab_worker;
GRANT SELECT ON lab.mail,lab.task,lab.progress TO lab_app,lab_worker;
GRANT INSERT ON lab.task,lab.routing TO lab_app;
GRANT SELECT ON lab.routing TO lab_worker;
GRANT INSERT ON lab.progress TO lab_app,lab_worker;
GRANT UPDATE(state) ON lab.task TO lab_app;
GRANT UPDATE(state,result,executions) ON lab.task TO lab_worker;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mail','task','progress'] LOOP
   EXECUTE format('ALTER TABLE lab.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE lab.%I FORCE ROW LEVEL SECURITY',t);
   IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='lab' AND tablename=t AND policyname='own_rows') THEN
     EXECUTE format('CREATE POLICY own_rows ON lab.%I USING (org=current_setting(''lab.org'',true) AND actor=current_setting(''lab.actor'',true))',t);
   END IF;
 END LOOP;
END $$;
INSERT INTO lab.mail VALUES
 ('demo','A','m1','资料确认','已收到材料'),
 ('demo','A','m2','演示时间','客户希望下周演示产品'),
 ('demo','B','m3','会议安排','周五开会'),
 ('other','A','m2','另一组织','仅供隔离测试')
ON CONFLICT DO NOTHING;
COMMIT;
