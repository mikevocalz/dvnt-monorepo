const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

test('private feedback remains separate, permissioned and invisible to public reviews', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      CREATE TABLE events(id integer PRIMARY KEY, host_id text, start_date timestamptz, end_date timestamptz);
      CREATE TABLE users(id integer PRIMARY KEY, auth_id text UNIQUE);
      CREATE TABLE event_co_organizers(event_id integer, user_id text, role text, accepted boolean);
      CREATE TABLE tickets(event_id integer, user_id text, status text, category text);
      CREATE TABLE event_rsvps(event_id integer, user_id text, status text);
      CREATE TABLE event_reviews(event_id integer, user_id integer, rating integer, comment text);
      CREATE FUNCTION public.can_view_event(p_event_id integer) RETURNS boolean LANGUAGE sql STABLE AS
        $$ SELECT p_event_id IN (11,12,13) $$;
      GRANT SELECT ON event_reviews TO anon, authenticated;
      GRANT INSERT, UPDATE ON event_reviews TO authenticated;
      INSERT INTO events VALUES
        (11,'host',now()-'2 days'::interval,now()-'1 day'::interval),
        (12,'other-host',now()-'2 days'::interval,now()-'1 day'::interval),
        (13,'host',now()+'1 day'::interval,now()+'2 days'::interval),
        (14,'host',now()-'2 days'::interval,now()-'1 day'::interval);
      INSERT INTO users VALUES (1,'host'),(2,'buyer'),(3,'cohost'),(4,'scanner'),(5,'other-host'),(6,'outsider'),(7,'rsvp'),(8,'pending');
      INSERT INTO event_co_organizers VALUES (11,'cohost','admin',true),(11,'scanner','scanner',true),(11,'pending','admin',false);
      INSERT INTO tickets VALUES (11,'buyer','scanned','admission'),(11,'outsider','active','addon'),(13,'buyer','active','admission');
      INSERT INTO event_rsvps VALUES (11,'rsvp','going');
      INSERT INTO event_reviews VALUES (11,2,1,'Old negative public review'),(11,7,5,'Old positive public review');
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20261204170000_event_private_feedback.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20261204201000_event_public_reviews_display.sql'), 'utf8'));
    const settings = async (id) => (await db.query('SELECT public.get_event_feedback_settings($1) AS settings',[id])).rows[0].settings;
    const setDisplay = (id,visible) => db.query('SELECT public.set_event_public_reviews_visible($1,$2)',[id,visible]);
    async function as(user, role = 'authenticated') {
      await db.exec('RESET ROLE');
      await db.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({sub:user, role})]);
      await db.exec('SET ROLE ' + role);
    }
    const mode = async (id) => (await db.query('SELECT public.get_event_feedback_mode($1) AS mode',[id])).rows[0].mode;
    const feedback = (id) => db.query('SELECT * FROM public.get_event_private_feedback($1)', [id]);
    const submit = (id,rating,comment) => db.query('SELECT public.submit_event_private_feedback($1,$2,$3)',[id,rating,comment]);
    const setMode = (id,on) => db.query('SELECT public.set_event_feedback_mode($1,$2)',[id,on]);
    const denied = { code: '42501' };

    await as('host');
    assert.equal(await mode(11), false);
    assert.deepEqual(await settings(11), {privateFeedback:false,showPublicReviews:true});
    await setDisplay(11,false);
    assert.deepEqual(await settings(11), {privateFeedback:false,showPublicReviews:false});
    await setMode(11,true);
    await setMode(13,true);
    await setMode(14,true);
    assert.equal(await mode(11), true);
    assert.deepEqual(await settings(11), {privateFeedback:true,showPublicReviews:false});
    await setDisplay(11,true);
    assert.deepEqual(await settings(11), {privateFeedback:true,showPublicReviews:true});
    await setDisplay(11,false);
    assert.equal(await mode(12), false);
    await assert.rejects(setMode(12,true), denied);
    await assert.rejects(submit(11,5,'not an attendee'), denied);

    await as(null,'anon');
    assert.equal(await mode(11), true);
    assert.equal(await mode(14), null);
    assert.equal(await settings(14), null);
    assert.deepEqual(await settings(11), {privateFeedback:true,showPublicReviews:false});
    await assert.rejects(setDisplay(11,true), denied);
    await assert.rejects(feedback(11), denied);
    await assert.rejects(submit(11,3,'not anonymous'), denied);
    await assert.rejects(db.query('SELECT * FROM event_private_feedback'), denied);
    assert.deepEqual((await db.query('SELECT rating FROM event_reviews ORDER BY rating')).rows, [{rating:1},{rating:5}]);

    await as('buyer');
    await assert.rejects(setMode(11,false), denied);
    await assert.rejects(setDisplay(11,true), denied);
    await assert.rejects(feedback(11), denied);
    await assert.rejects(submit(13,2,'event has not ended'), denied);
    await assert.rejects(submit(11,6,'invalid rating'), {code:'23514'});
    await assert.rejects(submit(11,1,'a'.repeat(2001)), {code:'23514'});
    await submit(11,1,'first draft');
    await submit(11,2,'negative private feedback');
    await assert.rejects(db.query("INSERT INTO event_reviews VALUES (11,2,2,'stale public UI')"), denied);
    await assert.rejects(db.query("UPDATE event_reviews SET rating = 3 WHERE event_id = 11 AND user_id = 2"), denied);
    await db.query("INSERT INTO event_reviews VALUES (12,2,2,'still public elsewhere')");
    await as('outsider');
    await assert.rejects(submit(11,5,'addon alone is not admission'), denied);
    await as('rsvp');
    await submit(11,5,'positive private feedback');
    for (const person of ['scanner','other-host','pending']) {
      await as(person);
      await assert.rejects(feedback(11), denied);
      await assert.rejects(setMode(11,false), denied);
    await assert.rejects(setDisplay(11,true), denied);
    }
    await as('cohost');
    const rows = (await feedback(11)).rows;
    assert.deepEqual(rows.map(({rating,comment}) => ({rating,comment})).sort((a,b) => a.rating-b.rating), [
      {rating:2,comment:'negative private feedback'}, {rating:5,comment:'positive private feedback'},
    ]);
    assert.deepEqual(Object.keys(rows[0]).sort(), ['comment','rating','updated_at']);
    await setMode(11,false);
    assert.equal((await feedback(11)).rows.length, 2);

    await as('buyer');
    await assert.rejects(submit(11,1,'stale private UI'), denied);
    assert.deepEqual((await db.query('SELECT rating FROM event_reviews WHERE event_id=11 ORDER BY rating')).rows, [{rating:1},{rating:5}]);
    await db.exec('RESET ROLE');
    await db.query("DELETE FROM users WHERE auth_id = 'buyer'");
    await as('host');
    assert.equal((await feedback(11)).rows.length, 1);
  } finally { await db.close(); }
});
