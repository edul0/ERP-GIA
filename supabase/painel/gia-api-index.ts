// Versão para colar no painel do Supabase (Edge Functions > gia-api > index.ts).
// É o mesmo index.ts com lib/records.ts já incluído, para não precisar criar esse arquivo.
import {canManageMaintenance} from './lib/permissions.ts';
import { createClient } from "npm:@supabase/supabase-js@2.99.3";
import { parseData, emptyData, recordSchemas } from "./lib/data.ts";

// ---- início de lib/records.ts ----
export const CATEGORIES = ['expenses', 'drivers', 'trucks', 'maintenance', 'trackingData'] as const;
export type Category = typeof CATEGORIES[number];
// data null = registro excluído (no banco ele só é marcado com deleted_at, nunca apagado).
// position só vale para registro novo: negativo e menor a cada salvamento, para o novo aparecer no topo.
export interface RecordChange { category: Category; id: string; data: unknown | null; position: number; }
export type RecordSet = Record<Category, unknown[]>;
export const recordId = (item: any): string => String(item?.id ?? item?.driverId ?? '');

export function diffRecords(base: RecordSet, local: RecordSet, stamp = -Date.now()): RecordChange[] {
  const changes: RecordChange[] = [];
  for (const category of CATEGORIES) {
    const before = new Map((base[category] || []).map(item => [recordId(item), JSON.stringify(item)]));
    const seen = new Set<string>();
    (local[category] || []).forEach((item, position) => {
      const id = recordId(item);
      seen.add(id);
      const old = before.get(id);
      if (old !== JSON.stringify(item)) changes.push({ category, id, data: item, position: old === undefined ? stamp + position : 0 });
    });
    for (const id of before.keys()) if (!seen.has(id)) changes.push({ category, id, data: null, position: 0 });
  }
  return changes;
}
// ---- fim de lib/records.ts ----

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const allowedOrigins = ["https://giafrotas.vercel.app", "http://127.0.0.1:3001", "http://localhost:3001"];
const hash = async (value: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map(v => v.toString(16).padStart(2,"0")).join("");
// Carrega todos os registros ativos, em páginas de 1000 (limite do Supabase por consulta).
async function loadRecords(workspaceId: string) {
 const data: Record<Category, unknown[]> = { expenses: [], drivers: [], trucks: [], maintenance: [], trackingData: [] };
 for (let from = 0; ; from += 1000) {
  const page = await db.from("gia_records").select("category,data").eq("workspace_id", workspaceId).is("deleted_at", null).order("position").order("updated_at", { ascending: false }).order("id").range(from, from + 999);
  if (page.error) throw page.error;
  for (const row of page.data) data[row.category as Category].push(row.data);
  if (page.data.length < 1000) break;
 }
 const last = await db.from("gia_records").select("change_seq").eq("workspace_id", workspaceId).order("change_seq", { ascending: false }).limit(1).maybeSingle();
 if (last.error) throw last.error;
 return { data, revision: Number(last.data?.change_seq || 0) };
}
Deno.serve(async (req: Request) => {
 const origin = req.headers.get("origin") || "";
 const headers = { "Access-Control-Allow-Origin": allowedOrigins.includes(origin) ? origin : allowedOrigins[0], "Access-Control-Allow-Headers": "authorization, content-type, apikey", "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin" };
 const respond = (body: unknown, status=200) => new Response(JSON.stringify(body), { status, headers });
 if(req.method==="OPTIONS") return new Response(null, {headers});
 if(origin && !allowedOrigins.includes(origin)) return respond({error:"Origem não autorizada."},403);
 const action = new URL(req.url).pathname.split("/").pop();
 try {
  if(action==="login" && req.method==="POST") {
   const input=await req.json();
   if(typeof input.username!=="string" || typeof input.password!=="string" || input.username.length>100 || input.password.length>256) return respond({error:"Usuário ou senha inválidos."},400);
   const ip=req.headers.get("x-forwarded-for")?.split(",")[0] || "unknown";
   for(const key of [await hash("ip:"+ip), await hash("user:"+input.username.trim().toLowerCase())]) {
    const limit=await db.rpc("gia_rate_limit",{p_key:key}); if(limit.error) throw limit.error;
    if(!limit.data) return respond({error:"Muitas tentativas. Aguarde 15 minutos."},429);
   }
   const result=await db.rpc("gia_check_password",{p_username:input.username.trim(),p_password:input.password});
   if(result.error) throw result.error;
   const user=result.data?.[0]; if(!user) return respond({error:"Usuário ou senha inválidos."},401);
   const token=crypto.randomUUID()+crypto.randomUUID();
   const session=await db.from("gia_sessions").insert({token_hash:await hash(token),user_id:user.id,expires_at:new Date(Date.now()+8*3600000).toISOString()}); if(session.error) throw session.error;
   return respond({user,token});
  }
  const token=(req.headers.get("authorization")||"").replace(/^Bearer /,"");
  if(!token) return respond({error:"Entre novamente."},401);
  const session=await db.from("gia_sessions").select("user_id").eq("token_hash",await hash(token)).gt("expires_at",new Date().toISOString()).maybeSingle();
  if(session.error) throw session.error;
  if(!session.data) return respond({error:"Sessão expirada. Entre novamente."},401);
  const profile=await db.from("gia_users").select("id,username,role,disabled").eq("id",session.data.user_id).single();
  if(profile.error) throw profile.error;
  if(profile.data.disabled) return respond({error:"Acesso desativado."},403);
  const {disabled,...user}=profile.data;
  if(action==="profile" && req.method==="GET") return respond(user);
  if(action==="logout" && req.method==="POST") { const result=await db.from("gia_sessions").delete().eq("token_hash",await hash(token)); if(result.error) throw result.error; return respond({ok:true}); }
  if(action==="users" && req.method==="POST") {
   if(user.role!=="admin") return respond({error:"Somente o administrador pode gerenciar acessos."},403);
   const input=await req.json();
   if(input.id===user.id && (input.disable || input.role!=="admin")) return respond({error:"Você não pode remover seu próprio acesso."},400);
   if(input.disable) { const result=await db.from("gia_users").update({disabled:true}).eq("id",input.id); if(result.error) throw result.error; return respond({ok:true}); }
   if(typeof input.username!=="string" || !/^[a-zA-Z0-9._-]{2,80}$/.test(input.username) || !["admin","user","finance","mechanic","viewer"].includes(input.role)) return respond({error:"Informe usuário e permissão válidos."},400);
   if((input.password != null && typeof input.password!=="string") || (!input.id && !input.password?.trim()) || (typeof input.password==="string" && new TextEncoder().encode(input.password).length>72)) return respond({error:"Informe a senha desejada (até 72 bytes). Ao editar, deixe em branco para manter a senha atual."},400);
   const result=await db.rpc("gia_save_user",{p_id:input.id||crypto.randomUUID(),p_username:input.username,p_password:input.password||null,p_role:input.role});
   if(result.error) throw result.error;
   return respond({ok:true});
  }
  if(action==="workspaces" && req.method==="GET") {
   if(user.role!=="admin") return respond({error:"Acesso restrito."},403);
   const owners=await db.from("gia_users").select("id,username").eq("disabled",false).order("username");
   if(owners.error) throw owners.error; return respond(owners.data);
  }
  // A base existente do Marcio passa a ser a base única da empresa, preservando histórico e revisões.
  const owner="company";
  const workspaceId="user:u2";
  if(action==="audit" && req.method==="GET") {
   const result=await db.from("gia_audit").select("id,revision,actor_name,entity,entity_id,action,label,occurred_at").eq("workspace_id",workspaceId).order("occurred_at",{ascending:false}).limit(200);if(result.error)throw result.error;return respond(result.data);
  }
  if(action==="editing" && req.method==="POST") {
   if(user.role==="viewer")return respond({error:"Seu perfil permite apenas consulta."},403);
   const input=await req.json();if(typeof input.id!=="string" || input.id.length>100)return respond({error:"Ficha inválida."},400);
   if(input.release){const result=await db.from("gia_editing").delete().eq("workspace_id",workspaceId).eq("record_id",input.id).eq("user_id",user.id);if(result.error)throw result.error;return respond({ok:true});}
   const result=await db.rpc("gia_claim_edit",{p_workspace:workspaceId,p_record:input.id,p_user:user.id});if(result.error)throw result.error;
   if(!result.data){const lock=await db.from("gia_editing").select("user_id").eq("workspace_id",workspaceId).eq("record_id",input.id).single();const editor=await db.from("gia_users").select("username").eq("id",lock.data?.user_id).maybeSingle();return respond({error:`${editor.data?.username||'Outro funcionário'} está editando esta ficha. Aguarde a conclusão.`},409);}
   return respond({ok:true});
  }
  if(action==="data" && req.method==="GET") {
   const {data:records,revision}=await loadRecords(workspaceId);
   const data:any={...records,revision};
   if(user.role==="admin") { const users=await db.from("gia_users").select("id,username,role").eq("disabled",false); if(users.error) throw users.error; data.users=users.data||[]; } else data.users=[];
   return respond({...parseData(data),workspaceOwner:owner});
  }
  if(action==="data" && req.method==="PUT") {
   if(user.role==="viewer") return respond({error:"Seu perfil permite apenas consulta."},403);
   if(Number(req.headers.get("content-length")||0)>8000000) return respond({error:"Alterações grandes demais. Envie anexos pelo armazenamento."},413);
   const body=await req.json();
   let changes:RecordChange[];
   if(Array.isArray(body?.changes)) changes=body.changes;
   else {
    // Aba aberta antes da atualização: aceita só se ela carregou a base antiga e calcula o que mudou em relação a ela.
    const legacy=await db.from("gia_workspaces").select("data,revision").eq("id",workspaceId).maybeSingle(); if(legacy.error) throw legacy.error;
    if(!legacy.data || body?.revision!==legacy.data.revision) return respond({error:"O sistema foi atualizado. Recarregue a página (F5) para continuar salvando."},409);
    changes=diffRecords(legacy.data.data,parseData(body) as any);
   }
   if(changes.length>5000) return respond({error:"Alterações demais de uma vez."},413);
   const touched=new Set<string>();
   const clean:RecordChange[]=[];
   for(const change of changes){
    if(!CATEGORIES.includes(change?.category) || typeof change.id!=="string" || !change.id || change.id.length>100 || typeof change.position!=="number" || !Number.isFinite(change.position) || change.data===undefined) return respond({error:"Alteração inválida."},400);
    let data:unknown=null;
    if(change.data!==null){
     // Grava só o que passou na validação (campos desconhecidos são descartados).
     const parsed=(recordSchemas as any)[change.category].safeParse(change.data);
     if(!parsed.success || recordId(parsed.data)!==change.id) return respond({error:"A alteração contém dados inválidos. Nenhum registro foi substituído."},400);
     data=parsed.data;
    }
    clean.push({category:change.category,id:change.id,data,position:change.position});
    touched.add(change.category);
   }
   changes=clean;
   if(touched.has("maintenance") && !canManageMaintenance(user)) return respond({error:"Seu perfil não permite alterar manutenção."},403);
   if(user.role==="mechanic" && [...touched].some(category=>category!=="maintenance")) return respond({error:"Seu perfil permite alterar apenas manutenção."},403);
   if(!changes.length){const {revision}=await loadRecords(workspaceId);return respond({revision});}
   const result=await db.rpc("gia_apply_changes",{p_workspace:workspaceId,p_user:user.id,p_changes:changes});
   if(result.error?.code==="P0003")return respond({error:result.error.message+" Nenhum registro foi substituído."},409);
   if(result.error?.code==="P0002")return respond({error:"Outro funcionário está editando uma ficha alterada. Aguarde a conclusão; suas alterações continuam na tela."},409);
   if(result.error) throw result.error;
   return respond({revision:Number(result.data)});
  }
 if(action==="upload" && req.method==="POST") {
   if(user.role==="viewer") return respond({error:"Seu perfil permite apenas consulta."},403);
   const form=await req.formData(); const file=form.get("file");
   const types=["image/jpeg","image/png","image/webp","application/pdf","text/csv","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
   if(!(file instanceof File) || !types.includes(file.type) || file.size>10485760 || file.size===0) return respond({error:"Envie JPG, PNG, WebP, PDF, CSV, XLSX ou DOCX de até 10 MB."},400);
   const path=owner+"/"+crypto.randomUUID()+"/"+file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
   const result=await db.storage.from("gia-attachments").upload(path,file,{contentType:file.type,upsert:false}); if(result.error) throw result.error;
   return respond({id:crypto.randomUUID(),name:file.name,path,mimeType:file.type,size:file.size});
  }
  if(action==="file" && req.method==="POST") {
   const {path}=await req.json();
   if(typeof path!=="string" || path.includes("..")) return respond({error:"Anexo não autorizado."},403);
   const base=await loadRecords(workspaceId);
   const linked=(base.data.expenses as any[]).some((record:any)=>(record.attachments||[]).some((attachment:any)=>attachment.path===path));
   if(!path.startsWith(owner+"/") && !linked) return respond({error:"Anexo não autorizado."},403);
   const result=await db.storage.from("gia-attachments").createSignedUrl(path,300); if(result.error) throw result.error;
   return respond({url:result.data.signedUrl});
  }
  return respond({error:"Operação não disponível."},404);
 } catch(error) { console.error("gia-api",error instanceof Error?error.message:"Database error"); return respond({error:"Não foi possível concluir. Nenhum dado local foi descartado."},500); }
});
