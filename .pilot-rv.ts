import { extractRuleValues } from "./src/lib/regulation-values.server";
const ids: Record<string,string> = {
  Luzern:"5e7c2ec6-23cf-4cff-9086-129a83a0f562", Emmen:"22ba8777-bb76-42cf-b48f-b9a4ca5a8b9d",
  Kriens:"802bcdc6-4f7b-401f-a241-20f0153d22d4", Horw:"db7f1dfe-e357-4d6b-a4ed-476e738599b0",
  Ebikon:"22771c6d-d924-4fb6-a218-d5db5d3dc8c8" };
await Promise.all(Object.entries(ids).map(async ([n,id]) => {
  const t=Date.now();
  try { const r = await extractRuleValues(id); console.log(n, JSON.stringify(r), (Date.now()-t)/1000+"s"); }
  catch(e){ console.log(n,"ERR",(e as Error).message); }
}));
