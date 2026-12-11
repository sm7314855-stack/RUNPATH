// Public prototype: only Busan coordinates, no caller-selected upstream or profile.
const boundary=require('../data/busan-boundary.json');
const URL='https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
const polygons=boundary.coordinates.map(rings=>{const outer=rings[0];let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;for(const [x,y] of outer){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}return {rings,x0,y0,x1,y1}});
function ringContains(p,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [a,b]=ring[j],[c,d]=ring[i],dx=c-a,dy=d-b;const cross=(p[0]-a)*dy-(p[1]-b)*dx;if((dx!==0||dy!==0)&&Math.abs(cross)<1e-12&&p[0]>=Math.min(a,c)-1e-10&&p[0]<=Math.max(a,c)+1e-10&&p[1]>=Math.min(b,d)-1e-10&&p[1]<=Math.max(b,d)+1e-10)return true;if((b>p[1])!==(d>p[1])&&p[0]<(c-a)*(p[1]-b)/(d-b)+a)inside=!inside}return inside}
function inBusan(p){return polygons.some(({rings,x0,y0,x1,y1})=>p[0]>=x0&&p[0]<=x1&&p[1]>=y0&&p[1]<=y1&&ringContains(p,rings[0])&&!rings.slice(1).some(r=>ringContains(p,r)))}
function valid(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&inBusan(p)}
function meters(a,b){return Math.hypot((b[0]-a[0])*91000,(b[1]-a[1])*111000)}
function checkRoute(c){let samples=0;for(let i=0;i<c.length;i++){if(!valid(c[i]))return false;if(i){const a=c[i-1],b=c[i],n=Math.ceil(meters(a,b)/25);samples+=n;if(samples>10000)return false;for(let j=1;j<n;j++)if(!inBusan([a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n]))return false}}return true}
let usage={minute:0,day:0,m:0,d:0};
function reserve(){const now=Date.now(),minute=Math.floor(now/60000),day=Math.floor(now/86400000);if(usage.minute!==minute){usage.minute=minute;usage.m=0}if(usage.day!==day){usage.day=day;usage.d=0}if(usage.m>=20||usage.d>=200)return false;usage.m++;usage.d++;return true}
function err(res,s,error){return res.status(s).json({error})}
// Sample each path on a 45 m grid; reject near-identical geometry even if reversed.
function footprint(path){const cells=new Set();for(let i=0;i<path.length;i++){const a=path[i],b=path[i+1]||a,n=Math.max(1,Math.ceil(meters(a,b)/20));for(let j=0;j<=n;j++){const x=a[0]+(b[0]-a[0])*j/n,y=a[1]+(b[1]-a[1])*j/n;cells.add(Math.round(x*91000/45)+':'+Math.round(y*111000/45))}}return cells}
function similar(a,b){let shared=0;for(const cell of a)if(b.has(cell))shared++;return shared/(a.size+b.size-shared)>=.82}
async function recommend(coordinates,round,targetMeters,seed){
 const found=[];let attempted=0,lastStatus=0;
 async function call(body){
  if(!reserve()){lastStatus=429;return}
  attempted++;
  try{const r=await fetch(URL,{method:'POST',headers:{Authorization:process.env.ORS_API_KEY,'Content-Type':'application/json',Accept:'application/geo+json, application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000),redirect:'error'});if(!r.ok){lastStatus=r.status;return}
  const d=await r.json();for(const f of d.features||[]){const c=f.geometry?.coordinates,s=f.properties?.summary;if(f.geometry?.type!=='LineString'||!Array.isArray(c)||c.length<2||c.length>30000||!Number.isFinite(s?.distance)||s.distance<=0||!Number.isFinite(s?.duration)||s.duration<0)continue;
  const path=c.map(p=>Array.isArray(p)?p.slice(0,2):null);if(!checkRoute(path)||meters(coordinates[0],path[0])>100)continue;if(meters(round?coordinates[0]:coordinates[1],path.at(-1))>100||round&&meters(path[0],path.at(-1))>20)continue;
  const fp=footprint(path);const item={mode:round?'round':'point',coordinates:path,distanceMeters:s.distance,durationSeconds:s.duration,...(round?{targetMeters,differenceMeters:s.distance-targetMeters}:{}),fp};
  const duplicate=found.findIndex(x=>similar(x.fp,fp));if(duplicate<0)found.push(item);else if(round?Math.abs(item.differenceMeters)<Math.abs(found[duplicate].differenceMeters):item.distanceMeters<found[duplicate].distanceMeters)found[duplicate]=item;
  }}catch{lastStatus=502}
 }
 const base={coordinates,instructions:false};const loop=(length,i)=>call({...base,options:{round_trip:{length:Math.round(length),points:5,seed:(seed+i*7919-1)%1000000+1}}});
 if(round){await Promise.all([loop(targetMeters*.8,0),loop(targetMeters*.65,1),loop(targetMeters,2)]);
 if(lastStatus!==429&&(found.length<3||found.some(x=>Math.abs(x.differenceMeters)>targetMeters*.15))){const best=found.slice().sort((a,b)=>Math.abs(a.differenceMeters)-Math.abs(b.differenceMeters))[0];const calibrated=best?Math.max(targetMeters*.4,Math.min(targetMeters,targetMeters*targetMeters/best.distanceMeters*.8)):targetMeters*.75;await Promise.all([loop(calibrated,3),loop(calibrated*.9,4)])}}
 else{await call({...base,alternative_routes:{target_count:3,weight_factor:1.6,share_factor:.6}});if(found.length<3&&lastStatus!==429)await call({...base,alternative_routes:{target_count:3,weight_factor:2,share_factor:.8}});if(!found.length&&lastStatus!==429)await call(base)}
 found.sort((a,b)=>round?Math.abs(a.differenceMeters)-Math.abs(b.differenceMeters):a.distanceMeters-b.distanceMeters);
 return {routes:found.slice(0,3).map(({fp,...x})=>x),attempted,lastStatus};
}
module.exports=async function(req,res){res.setHeader('Cache-Control','no-store');let coordinates,round=false,targetMeters,seed,multi=false;
if(req.method==='POST'){if(!String(req.headers?.['content-type']||'').startsWith('application/json'))return err(res,415,'JSON 요청만 지원합니다.');try{const b=typeof req.body==='string'?JSON.parse(req.body):req.body;coordinates=b?.coordinates;if(b?.mode!==undefined&&b.mode!=='point'&&b.mode!=='round')return err(res,400,'지원하지 않는 경로 유형입니다.');round=b?.mode==='round';targetMeters=b?.targetMeters;seed=b?.seed;multi=b?.recommend===true}catch{return err(res,400,'요청 형식 오류')}}
else if(req.method==='GET'&&req.query?.probe==='recommend'){multi=true;round=req.query?.mode!=='point';coordinates=round?[[129.09854,35.13802]]:[[129.09854,35.13802],[129.11813,35.15313]];targetMeters=Number(req.query?.distance||5000);seed=Number(req.query?.seed||42)}
else if(req.method==='GET'&&req.query?.probe==='round'){round=true;coordinates=[[129.09854,35.13802]];targetMeters=Number(req.query?.distance||3000);seed=Number(req.query?.seed||1)}
else if(req.method==='GET'&&req.query?.probe==='inside')coordinates=[[129.09854,35.13802],[129.11813,35.15313]];
else if(req.method==='GET'&&req.query?.probe==='outside')coordinates=[[126.978,37.5665],[129.11813,35.15313]];
else{res.setHeader('Allow','POST');return err(res,405,'경로 요청은 POST를 사용하세요.')}
if(!Array.isArray(coordinates)||coordinates.length!==(round?1:2)||!coordinates.every(valid))return err(res,400,'출발지와 목적지는 부산광역시 행정경계 안에 있어야 합니다.');
if(round){if(![1000,3000,5000,10000].includes(targetMeters))return err(res,400,'목표 거리는 1km(테스트용), 3km, 5km, 10km만 지원합니다.');if(seed===undefined)seed=Math.floor(Math.random()*1000000)+1;if(!Number.isInteger(seed)||seed<1||seed>1000000)return err(res,400,'경로 생성 번호가 올바르지 않습니다.')}else if(meters(...coordinates)<20||meters(...coordinates)>45000)return err(res,400,'두 지점은 20m 이상, 직선거리 45km 이내여야 합니다.');
if(!process.env.ORS_API_KEY)return err(res,503,'서버 API 키 설정을 확인하세요.');if(multi){const result=await recommend(coordinates,round,targetMeters,seed);if(!result.routes.length)return err(res,result.lastStatus===429?429:422,'부산 내 유효한 경로를 찾지 못했습니다. 출발점 또는 거리를 바꿔 주세요.');return res.status(200).json({mode:round?'round':'point',routes:result.routes,attempted:result.attempted,source:'openrouteservice by HeiGIT; OpenStreetMap contributors',requestedCount:3,partial:result.routes.length<3})}if(!reserve())return err(res,429,'프로토타입 호출량 제한에 도달했습니다.');
try{const r=await fetch(URL,{method:'POST',headers:{Authorization:process.env.ORS_API_KEY,'Content-Type':'application/json',Accept:'application/geo+json, application/json'},body:JSON.stringify({coordinates,instructions:false,...(round?{options:{round_trip:{length:targetMeters,points:5,seed}}}: {})}),signal:AbortSignal.timeout(15000),redirect:'error'});if(!r.ok)return err(res,r.status===429?429:502,'경로 서비스 오류 (HTTP '+r.status+')');const data=await r.json(),f=data.features?.[0],c=f?.geometry?.coordinates,s=f?.properties?.summary;if(f?.geometry?.type!=='LineString'||!Array.isArray(c)||c.length<2||c.length>30000||!Number.isFinite(s?.distance)||!Number.isFinite(s?.duration))return err(res,502,'경로 응답 형식 오류');const path=c.map(p=>Array.isArray(p)?p.slice(0,2):null);if(!checkRoute(path))return err(res,422,'계산된 경로가 부산 경계를 벗어나거나 경계 데이터로 검증되지 않습니다. 다른 지점을 선택해 주세요.');if(round&&(meters(path[0],path.at(-1))>20||meters(coordinates[0],path[0])>100||s.distance<=0))return err(res,422,'출발점으로 돌아오는 순환 경로를 확인하지 못했습니다. 다시 생성해 주세요.');return res.status(200).json({mode:round?'round':'point',...(round?{targetMeters,seed,differenceMeters:s.distance-targetMeters}:{}),coordinates:path,distanceMeters:s.distance,durationSeconds:s.duration,source:'openrouteservice by HeiGIT; OpenStreetMap contributors',profile:'foot-walking'})}catch{return err(res,502,'경로 서비스 연결 실패')}
};