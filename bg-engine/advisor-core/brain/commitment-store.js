'use strict';

const fs = require('node:fs');
const path = require('node:path');

function savePending(file, commitment) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(commitment), { encoding: 'utf8', flag: 'w' });
  try { fs.renameSync(temporary, file); }
  catch (error) { try { fs.rmSync(temporary, { force: true }); } catch (_) {} throw error; }
}

function loadPending(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function clearPending(file) { fs.rmSync(file, { force: true }); }

function retirePending(file,expected,record){
  const {createHash,randomUUID}=require('node:crypto');
  const bytes=fs.readFileSync(file),current=JSON.parse(bytes);
  if(expected.ownerPid!==process.pid||current.ownerPid!==expected.ownerPid
    ||!expected.commitmentId||current.commitmentId!==expected.commitmentId
    ||current.gameId!==expected.gameId)throw Error('pending-plan-owner-identity-changed');
  const dir=path.join(path.dirname(file),'retired-plan-intents');fs.mkdirSync(dir,{recursive:true});
  const archivePath=path.join(dir,`${Date.now()}-${randomUUID()}.json`),recordPath=archivePath+'.recovery.json';
  const hash=data=>createHash('sha256').update(data).digest('hex');
  fs.writeFileSync(archivePath,bytes,{flag:'wx'});
  if(!fs.readFileSync(archivePath).equals(bytes))throw Error('pending-plan-archive-integrity-failed');
  fs.writeFileSync(recordPath,JSON.stringify({...record,originalLength:bytes.length,originalSha256:hash(bytes),
    originalPlanCompleted:false,archivedAt:new Date().toISOString()},null,2),{flag:'wx'});
  if(!fs.readFileSync(file).equals(bytes))throw Error('pending-plan-owner-state-changed');
  fs.unlinkSync(file);
  return {archivePath,recordPath};
}
module.exports = { savePending, loadPending, clearPending, retirePending };
