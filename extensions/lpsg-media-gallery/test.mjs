import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const here=path.dirname(fileURLToPath(import.meta.url));
const run=(cmd,args)=>{const r=spawnSync(cmd,args,{cwd:here,stdio:'inherit'});if(r.status!==0)process.exit(r.status??1);};
run('python3',['build.py','--source-check']);
run(process.execPath,['--test',...fs.readdirSync(path.join(here,'test')).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>`test/${n}`)]);
run('python3',['-m','unittest','discover','-s','../../tests','-p','test_lpsg_build.py']);
