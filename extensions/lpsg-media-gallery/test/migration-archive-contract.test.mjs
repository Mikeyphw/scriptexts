import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=JSON.parse(fs.readFileSync(path.join(root,'modules.json'),'utf8')).map(n=>fs.readFileSync(path.join(root,'src',n),'utf8')).join('');
test("ZIP starts without forcing raw diagnostics open",()=>{const start=source.indexOf("function downloadAllAsZip"); const run=source.indexOf("function updateToastProgressOnly",start); assert.ok(start>0&&run>start); assert.equal(source.slice(start,run).includes("setDebugPanelVisible(true)"),false);});
test("friendly ZIP job center is persistent and diagnostics remain opt-in",()=>{for(const token of ["pg-zip-job-summary","ZIP_JOB_STORAGE_KEY","saveZipJobSummary(","restoreZipJobSummary(","Gallery Debug"]) assert.ok(source.includes(token),token);});
test("ZIP job center distinguishes completion, cancellation, failure and partial problems",()=>{for(const token of ['status: "complete"','"cancelled" : "failed"','Completed with problems','Retry failed items']) assert.ok(source.includes(token),token);});
