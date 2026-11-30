const {execFileSync}=require("node:child_process");
function run(args){console.log("VALIDATION_COMMAND",args.join(" "));execFileSync("pnpm",args,{stdio:"inherit"});}
(async()=>{
run(["exec","tsc","--noEmit"]);
run(["exec","eslint","app/api/orcamentos/route.ts","components/orcamentos/OrcamentosDraft.tsx","lib/clinisys/patients.ts","lib/clinisys/syncPatients.ts","app/api/(cron)/clinisys/patients/route.ts"]);
run(["exec","tsx","--test","scripts/test-orcamentos.ts"]);
run(["build"]);
const {syncClinisysPatients}=await import("../lib/clinisys/syncPatients.ts");
for(let i=0;i<10;i++){const r=await syncClinisysPatients();console.log("INITIAL_IMPORT",JSON.stringify(r));if(r.complete){const next=await syncClinisysPatients();console.log("INCREMENTAL_IMPORT",JSON.stringify(next));if(!next.complete)throw Error("incremental sync not complete");return;}if(r.skipped)throw Error("sync lock unavailable");}
throw Error("initial import did not finish");
})().catch(e=>{console.error("VALIDATION_FAILED",e.message);process.exit(1)});
