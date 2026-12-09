// The cursor and every filter are applied before LIMIT; no page-local approximation.
export class InvalidAdminQuery extends Error {}
const ID=/^[A-Za-z0-9_-]{1,96}$/;
const MAX_PAGE=40;
const NAME_SQL="COALESCE(NULLIF(s.display_label,''),t.name,s.code) COLLATE NOCASE";
const FILTERS=["q","sort","publication","mode","location_id","container_id","health","death","propagation",
  "min_height_cm","max_height_cm","min_capacity_l","max_capacity_l","germinated_from","germinated_to"];
const bad=()=>{throw new InvalidAdminQuery("Invalid specimen filter");};
function date(value){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||
    !Number.isFinite(Date.parse(value+"T00:00:00Z"))||new Date(value+"T00:00:00Z").toISOString().slice(0,10)!==value)bad();
  return value;
}
function encode(value){
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
function readCursor(raw,sort){
  if(!/^[A-Za-z0-9_-]{1,1024}$/.test(raw))bad();
  try{
    const tuple=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(
      atob(raw.replaceAll("-","+").replaceAll("_","/")),x=>x.charCodeAt(0))));
    if(!Array.isArray(tuple)||tuple.length!==3||tuple[0]!==sort||
      typeof tuple[1]!=="string"||!tuple[1]||tuple[1].length>(sort==="name"?180:40)||
      typeof tuple[2]!=="string"||!ID.test(tuple[2]))bad();
    return tuple;
  }catch{bad();}
}
function literalLike(value){return "%"+value.replace(/[!%_]/g,char=>"!"+char)+"%";}
function parse(params){
  for(const key of params.keys())if(!["limit","cursor",...FILTERS].includes(key)||params.getAll(key).length!==1)bad();
  const raw=params.get("limit"),limit=raw===null?20:Number(raw);
  if(raw!==null&&!/^[1-9][0-9]?$/.test(raw)||!Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE)bad();
  const sort=params.get("sort")??"recent";
  if(!["recent","name"].includes(sort))bad();
  const textFilter=(key,max)=>{
    const value=params.get(key);
    if(value===null)return null;
    if(!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))bad();
    return value.trim();
  };
  const id=key=>{const value=params.get(key);if(value!==null&&!ID.test(value))bad();return value;};
  const choice=(key,allowed)=>{const value=params.get(key);if(value!==null&&!allowed.includes(value))bad();return value;};
  const number=key=>{
    const value=params.get(key);
    if(value===null)return null;
    if(!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)||value.length>24||!Number.isFinite(Number(value))||Number(value)>100000)bad();
    return Number(value);
  };
  const minHeight=number("min_height_cm"),maxHeight=number("max_height_cm"),minCapacity=number("min_capacity_l"),maxCapacity=number("max_capacity_l");
  const germinatedFrom=params.has("germinated_from")?date(params.get("germinated_from")):null;
  const germinatedTo=params.has("germinated_to")?date(params.get("germinated_to")):null;
  if(minHeight!==null&&maxHeight!==null&&minHeight>maxHeight||
    minCapacity!==null&&maxCapacity!==null&&minCapacity>maxCapacity||
    germinatedFrom!==null&&germinatedTo!==null&&germinatedFrom>germinatedTo)bad();
  const token=params.get("cursor");
  return {limit,sort,cursor:token===null?null:readCursor(token,sort),
    q:textFilter("q",120),propagation:textFilter("propagation",120),
    publication:choice("publication",["public","private"]),mode:choice("mode",["ground","container","unknown","unrecorded"]),
    health:choice("health",["healthy","stressed","diseased","pest_damage","unknown","unrecorded"]),
    death:choice("death",["recorded","unrecorded"]),location:id("location_id"),container:id("container_id"),
    minHeight,maxHeight,minCapacity,maxCapacity,germinatedFrom,germinatedTo};
}
export async function readSpecimenPage(db,sql,params,project){
  const f=parse(params),where=[],bind=[];
  const clause=(expression,...values)=>{where.push(expression);bind.push(...values);};
  if(f.q!==null){
    const cols=["s.display_label","t.name","t.scientific_name","c.name","s.code","('#'||s.code)","state.location_name","state.container_name"];
    const pattern=literalLike(f.q);
    clause("("+cols.map(col=>col+" LIKE ? ESCAPE '!'").join(" OR ")+")",...cols.map(()=>pattern));
  }
  if(f.publication!==null)clause(f.publication==="public"?"l.published_at IS NOT NULL":"l.published_at IS NULL");
  if(f.mode!==null)f.mode==="unrecorded"?clause("state.cultivation_mode IS NULL"):clause("state.cultivation_mode=?",f.mode);
  if(f.health!==null)f.health==="unrecorded"?clause("state.health_status IS NULL"):clause("state.health_status=?",f.health);
  if(f.death!==null)clause(f.death==="recorded"?"state.death_on IS NOT NULL":"state.death_on IS NULL");
  if(f.location!==null)clause("state.location_id IN (WITH RECURSIVE descendants(id) AS (SELECT id FROM cultivation_locations WHERE id=? UNION SELECT x.id FROM cultivation_locations x JOIN descendants d ON x.parent_id=d.id) SELECT id FROM descendants)",f.location);
  if(f.container!==null)clause("state.container_id=?",f.container);
  if(f.propagation!==null)clause("s.propagation_method LIKE ? ESCAPE '!'",literalLike(f.propagation));
  for(const [key,column,op] of [["minHeight","height_cm",">="],["maxHeight","height_cm","<="],
    ["minCapacity","capacity_l",">="],["maxCapacity","capacity_l","<="],
    ["germinatedFrom","germinated_on",">="],["germinatedTo","germinated_on","<="]]){
    if(f[key]!==null)clause("state."+column+op+"?",f[key]);
  }
  const byName=f.sort==="name",key=byName?NAME_SQL:"s.updated_at",op=byName?">":"<",direction=byName?"ASC":"DESC";
  if(f.cursor)clause("("+key+op+"? OR ("+key+"=? AND s.id"+op+"?))",f.cursor[1],f.cursor[1],f.cursor[2]);
  const result=await db.prepare(sql+(where.length?" WHERE "+where.join(" AND "):"")+
    " ORDER BY "+key+" "+direction+",s.id "+direction+" LIMIT ?").bind(...bind,f.limit+1).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>f.limit+1)throw Error("Invalid specimen page");
  const items=result.results.slice(0,f.limit).map(project),last=items.at(-1);
  return {items,nextCursor:result.results.length>f.limit?
    encode([f.sort,byName?(last.display_label||last.taxon_name||last.code):last.updated_at,last.id]):null};
}
