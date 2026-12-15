import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
// Run with @electric-sql/pglite installed locally or available through NODE_PATH.
const { PGlite } = createRequire(import.meta.url)('@electric-sql/pglite');
const database = new PGlite();
await database.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE users(id int primary key);
INSERT INTO users values (4);
CREATE TABLE posts(id bigserial primary key, author_id int references users,
 content text, post_kind text, text_theme text, location text, is_nsfw bool,
 visibility text, likes_count int, comments_count int);
CREATE TABLE post_text_slides(post_id bigint, slide_index integer, content text);
CREATE TABLE posts_media(id text primary key, _parent_id bigint, type text,
 url text, _order integer, mime_type text, live_photo_video_url text);
`);
const mig='apps/mobile/supabase/migrations/';
await database.exec(fs.readFileSync(mig+'20260916091500_idempotent_post_publish.sql','utf8'));
const publish = async (id,payload) =>
 (await database.query('select public.create_post_idempotent(4,$1,$2)',[id,JSON.stringify(payload)])).rows[0].create_post_idempotent;
const text={post_kind:'text',content:'A post',slides:['A post','A second slide'],media:[],visibility:'public'};
const legacy=await publish('legacy-0001',text);
await database.exec(fs.readFileSync(mig+'20261211162000_post_link_url.sql','utf8'));
assert.equal((await publish('legacy-0001',text)).id,legacy.id);
assert.equal((await publish('legacy-0001',text)).link_url,null);
const textLinked={...text,link_url:'https://example.com/post?x=@#fragment'};
const first=await publish('with-link-text',textLinked);
assert.equal((await publish('with-link-text',textLinked)).id,first.id);
await assert.rejects(()=>publish('with-link-text',{...text,link_url:'https://changed.example/'}),/cannot change its payload/);
const media={post_kind:'media',content:'',slides:[],media:[{type:'image',url:'https://example.com/test.png'}],visibility:'public',link_url:'http://example.com/'};
const second=await publish('with-link-media',media);
assert.equal(second.link_url,media.link_url);
assert.equal((await database.query('select count(*) from posts_media')).rows[0].count,1);
assert.equal((await database.query('select link_url from posts where id = $1',[first.id])).rows[0].link_url,textLinked.link_url);
for (const link_url of ['javascript:alert(1)','https://login:pw@example.com','https://@example.com','https://example.com https://second.example','https://example.com\\bad']) {
 await assert.rejects(()=>publish('invalid-link',{...text,link_url}),/posts_link_url_http_check/);
}
assert.equal((await database.query('select count(*) from posts')).rows[0].count,3);
assert.equal((await database.query("select has_function_privilege('authenticated', 'public.create_post_idempotent(integer,text,jsonb)', 'EXECUTE') as allowed")).rows[0].allowed,false);
await database.close();
console.log('PASS SQL: pre-migration no-link retry, atomic text/media links, read-back, exact retry, changed-payload rejection, invalid links, and unchanged privilege boundary');
