// Jalankan dengan .dev.vars dan mutex inv-integration.lock. Tidak mengikuti redirect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const env = process.env, families = Number(env.FAMILIES ?? 314), windowSeconds = Number(env.WINDOW_SECONDS ?? 60);
const auth = new URL(env.SUPABASE_URL), worker = 'http://127.0.0.1:5173/api/wali/';
assert.ok(['localhost','127.0.0.1'].includes(auth.hostname) && auth.protocol === 'http:');
assert.ok(Number.isInteger(families) && families >= 1 && families <= 1000);
assert.ok(Number.isInteger(windowSeconds) && windowSeconds >= 1 && windowSeconds <= 86400);
const container = 'supabase-APlikasi-INventaris-database-cbba2b84b521';
function sql(input) {
  return execFileSync('docker', ['exec','-i',container,'psql','-X','-U','postgres','-d','postgres','-qAt','-v','ON_ERROR_STOP=1'], {input, encoding:'utf8'}).trim();
}
const tables = ['wali_session_santri','wali_grants','wali_rate_limits','audit_log','pakaian'];
function snapshot() {
  return JSON.parse(sql(`select json_build_object(${tables.map(t => `'${t}',(select count(*) from public.${t})`).join(',')},'db_bytes',pg_database_size(current_database()));`));
}
function post(url, headers, body) {
  return fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
}
function bump(obj,k) { obj[k]=(obj[k]??0)+1; }

test('314 keluarga memakai satu akun wali bersama tanpa saling menghambat',async () => {
  const room = randomUUID(), studentQuery=`select id from santri where kamar_id='${room}'`;
  const email=`wali-load-${room}@inventaris.test`, password=randomBytes(24).toString('base64url');
  const adminHeaders={apikey:env.SUPABASE_SECRET_KEY,Authorization:`Bearer ${env.SUPABASE_SECRET_KEY}`};
  const report={families,windowSeconds,completed:0,failed:{},steps:{}};
  const names=['login','scan','list1','input','list2'];
  const samples=Object.fromEntries(names.map(k=>[k,[]])), sessions=new Set();
  const since=new Date().toISOString();
  assert.match(env.DOCKER_HOST || execFileSync('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{encoding:'utf8'}).trim(),/^unix:\/\//);
  const initialCodes=Number(sql("select count(*) from santri where kode like 'T-9%';"));
  let actor, ids=[];
  try {
    const cat=sql('select id from kategori_pakaian where aktif and (batas_jumlah is null or batas_jumlah>=3) order by id limit 1;');
    assert.match(cat,/^[0-9a-f-]{36}$/);
    const created=await post(new URL('/auth/v1/admin/users',auth),adminHeaders,{email,password,email_confirm:true,app_metadata:{inventory_profile:{role:'wali',nama:'Load lokal'}}});
    assert.equal(created.status,200,'gagal membuat akun wali uji; tidak mengganti akun lama');
    actor=(await created.json()).id; assert.match(actor,/^[0-9a-f-]{36}$/);
    assert.equal(sql(`select role from profiles where user_id='${actor}' and aktif;`),'wali');
    const rows=sql(`begin; insert into kamar(id,kode,nama) values ('${room}','WL-${room.toUpperCase()}','Load lokal');
      insert into santri(kode,nama,kelas,kamar_id) select 'T-'||i,'Load '||i,'Uji','${room}' from generate_series(9000,9999) i where not exists(select from santri where kode='T-'||i) order by i limit ${families} returning id||'|'||kode; commit;`).split('\n').filter(Boolean).map(l=>l.split('|'));
    ids=rows.map(([id])=>id); assert.equal(rows.length,families);
    report.before=snapshot();
    const starts=[], epoch=performance.now();
    await Promise.all(rows.map(async ([id,qr])=>{
      await delay(Math.random()*windowSeconds*1000); starts.push(performance.now()-epoch);
      let token,grant;
      for(const name of names){
        let status='transport',reason, start=performance.now();
        try {
          const response=name==='login'?await post(new URL('/auth/v1/token?grant_type=password',auth),{apikey:env.SUPABASE_PUBLISHABLE_KEY},{email,password}):await post(worker+({scan:'scan',input:'input',list1:'pakaian',list2:'pakaian'}[name]),{Authorization:`Bearer ${token}`},name==='scan'?{qr}:name==='input'?{grant,kategori_id:cat,items:['Biru','Merah','Hijau'].map(warna=>({request_id:randomUUID(),warna}))}:{grant});
          status=response.status;
          const result=await response.json();
          if(!response.ok) reason=status;
          else if(name==='login'){
            token=result.access_token;
            const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
            assert.equal(claims.sub,actor); assert.ok(claims.session_id && !sessions.has(claims.session_id)); sessions.add(claims.session_id);
          } else if(name==='scan'){grant=result.data.grant; assert.ok(grant);}
          else if(name==='input') assert.equal(result.data.count,3);
          else assert.equal(result.data.groups.flatMap(g=>g.items).length,name==='list1'?0:3);
        }catch{reason=typeof status==='number' && status>=400?status:status==='transport'?status:'invalid_response';}
        samples[name].push({status,ms:performance.now()-start});
        if(reason){bump(report.failed,`${name}:${reason}`);return;}
      }
      report.completed++;
    }));
    report.startSpanMs=[Math.round(Math.min(...starts)),Math.round(Math.max(...starts))]; report.distinctSessions=sessions.size;
    for(const name of names){
      const rows=samples[name].sort((a,b)=>a.ms-b.ms),counts={};for(const r of rows)bump(counts,r.status);
      const pct=q=>rows.length?Math.round(rows[Math.ceil(q*rows.length)-1].ms):null;
      report.steps[name]={n:rows.length,status:counts,p50ms:pct(.5),p95ms:pct(.95),maxms:pct(1),http429:counts[429]??0,http403:counts[403]??0,http5xx:rows.filter(r=>r.status>=500&&r.status<600).length};
    }
    report.after=snapshot();report.delta=Object.fromEntries(Object.keys(report.before).map(k=>[k,report.after[k]-report.before[k]]));
    const logs=spawnSync('docker',['logs','--since',since,container],{encoding:'utf8',maxBuffer:16*1024*1024});
    report.dbConnectionLogErrors=logs.status!==0?null:((logs.stdout+logs.stderr).match(/too many clients|remaining connection slots|too many connections/gi)??[]).length;
    // Jatah dihitung per sesi login, bukan per akun bersama: pada jendela >= 60 dtk setiap keluarga harus selesai.
    // Jendela lebih pendek hanya diukur (batas mesin lokal: pool Auth/PostgREST kecil), tidak di-assert.
    if(windowSeconds>=60){assert.ok(!Object.values(report.steps).some(s=>s.http5xx),'ada 5xx');assert.equal(report.completed,families,'ada keluarga yang gagal: '+JSON.stringify(report.failed));assert.ok(!Object.values(report.steps).some(s=>s.http429),'ada 429: jatah masih dibagi antar keluarga');}
  }finally{
    sql(`begin; delete from foto_pakaian where pakaian_id in(select id from pakaian where santri_id in (${studentQuery}));
      delete from pakaian where santri_id in (${studentQuery}); delete from wali_session_santri where santri_id in (${studentQuery});
      delete from wali_grants where santri_id in (${studentQuery}); delete from private.wali_input_receipts where santri_id in (${studentQuery});
      delete from santri where kamar_id='${room}'; delete from kamar where id='${room}';
      delete from wali_rate_limits where key in (select prefix||user_id from profiles cross join unnest(array['scan:','list:','input:']) prefix where email='${email}'); commit;`);
    if(actor){const r=await fetch(new URL(`/auth/v1/admin/users/${actor}`,auth),{method:'DELETE',headers:adminHeaders,redirect:'error'});assert.ok(r.ok,'gagal menghapus akun uji');}
    report.cleanup={codesBefore:initialCodes,codesAfter:Number(sql("select count(*) from santri where kode like 'T-9%';")),testBindings:Number(sql(`select count(*) from wali_session_santri where santri_id=any(array[${ids.map(id=>`'${id}'`).join(',')}]::uuid[]);`))};
    console.log(JSON.stringify(report));assert.equal(report.cleanup.codesAfter,initialCodes);assert.equal(report.cleanup.testBindings,0);
  }
});
