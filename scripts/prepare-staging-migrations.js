// Local packaging only. The destructive cleanup is deliberately excluded.
import { readFile, readdir, mkdir, mkdtemp, copyFile, writeFile } from "node:fs/promises";
import { validateStagingConfig } from "./validate-staging-config.js";

const config=async name=>JSON.parse((await readFile(name,"utf8")).replace(/^\uFEFF/,""));
const staging=await config("wrangler.staging.jsonc");
if (validateStagingConfig(staging,await config("wrangler.production.jsonc")).length ||
    JSON.stringify(staging)!==JSON.stringify(await config("wrangler.jsonc"))) throw Error("Check staging configuration.");
const files=(await readdir("migrations")).filter(name=>/^000[1-8]_\w+\.sql$/.test(name)).sort();
if(files.length!==8 || files.some((name,i)=>!name.startsWith("000"+(i+1)+"_"))) throw Error("Expected exactly migrations 0001 to 0008.");
await mkdir(".wrangler",{recursive:true});
const dir=await mkdtemp(".wrangler/stage-");
await mkdir(dir+"/migrations");
for(const name of files) await copyFile("migrations/"+name,dir+"/migrations/"+name);
const {name,compatibility_date,d1_databases}=staging;
await writeFile(dir+"/wrangler.json",JSON.stringify({name,compatibility_date,d1_databases},null,2));
console.log(dir+"/wrangler.json");
