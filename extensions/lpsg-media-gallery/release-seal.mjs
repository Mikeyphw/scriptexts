import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const steps=[];
const run=(name,cmd,args)=>{const r=spawnSync(cmd,args,{cwd:here,encoding:'utf8'});steps.push({name,exit:r.status??1,stdout:r.stdout||'',stderr:r.stderr||''});if(r.status!==0)throw new Error(`${name}: exit ${r.status??1}`);};
try {
  run('extension source regression',process.execPath,['test.mjs']);
  run('XPI build','python3',['build.py']);
  const manifest=JSON.parse(fs.readFileSync(path.join(here,'src/manifest.json'),'utf8'));
  const file=path.join(here,'dist',`lpsg-media-gallery-${manifest.version}.xpi`);
  const sha=()=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const first=sha();
  run('independent deterministic XPI rebuild','python3',['build.py']);
  if(sha()!==first)throw new Error('XPI not reproducible');
  run('exact XPI validation','python3',['verify-package.py',file]);
  const report={ok:true,sha256:first,bytes:fs.statSync(file).size,steps};
  if(process.argv.includes('--json'))console.log(JSON.stringify(report,null,2));else console.log('LPSG extension release seal: PASS',first);
} catch(error) {
  const report={ok:false,error:String(error.message),steps};
  if(process.argv.includes('--json'))console.log(JSON.stringify(report,null,2));else{console.error(report.error);for(const step of steps)if(step.exit)console.error(step.stderr||step.stdout);}
  process.exitCode=1;
}
