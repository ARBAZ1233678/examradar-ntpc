import http from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash,createHmac,timingSafeEqual} from 'node:crypto';
const root=fileURLToPath(new URL('.',import.meta.url));
const env=process.env, yes=k=>env[k]==='true', real=v=>typeof v==='string'&&v.trim().length>0&&!/REPLACE|YOUR_PROJECT|example\.com/i.test(v);
const mode=env.PAYMENT_MODE==='live'?'live':'test';
const price=Number(env.PRICE_PAISE||14900),days=Number(env.ACCESS_DAYS||90);
const ref=Number(env.REFERENCE_PRICE_PAISE||29900), referencePrice=Number.isSafeInteger(ref)&&ref>price&&ref<=10000000?ref:null;
const prod=env.NODE_ENV==='production';
const preview=!prod&&yes('LOCAL_PREVIEW')&&/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.PUBLIC_BASE_URL||'');
const base=(env.PUBLIC_BASE_URL||env.RENDER_EXTERNAL_URL||'http://localhost:3000').replace(/\/$/,'');
const origin=new URL(base).origin;
const authOK=!preview&&['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'].every(k=>real(env[k]))&&/^https:\/\/[^/]+\.supabase\.co\/?$/.test(env.SUPABASE_URL||'');
const googleOK=authOK&&yes('GOOGLE_AUTH_ENABLED');
const otpOK=authOK&&env.EMAIL_OTP_ENABLED!=='false';
const merchantOK=['BUSINESS_NAME','BUSINESS_ADDRESS','SUPPORT_EMAIL','REFUND_POLICY'].every(k=>real(env[k]))&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.SUPPORT_EMAIL||'');
const keysOK=real(env.RAZORPAY_KEY_ID)&&env.RAZORPAY_KEY_ID.startsWith('rzp_'+mode+'_')&&real(env.RAZORPAY_KEY_SECRET)&&real(env.RAZORPAY_WEBHOOK_SECRET)&&env.RAZORPAY_WEBHOOK_SECRET.length>=24;
const payOK=!preview&&authOK&&merchantOK&&keysOK&&Number.isSafeInteger(price)&&price>=100&&price<=10000000&&Number.isSafeInteger(days)&&days>=1&&days<=3650&&(mode==='test'||(yes('LAUNCH_APPROVED')&&yes('PREMIUM_CONTENT_APPROVED')&&origin.startsWith('https://')));
const pyqOK=preview||yes('PYQ_REUSE_APPROVED');
const cat=JSON.parse(readFileSync(root+'private/catalogue.json','utf8'));
const papers=new Map(cat.map(p=>[p.id,p]));
const allowTest=email=>(env.TEST_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).includes(email.toLowerCase());
const hmac=(secret,message)=>createHmac('sha256',secret).update(message).digest('hex');
const safeEq=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]+$/.test(b)&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const hash=s=>createHash('sha256').update(s).digest('hex');
const err=(status,msg)=>Object.assign(new Error(msg),{status});
const assert=(v,status,msg)=>{if(!v)throw err(status,msg);};
const j=async(url,options={})=>{let r;try{r=await fetch(url,{...options,signal:AbortSignal.timeout(12000)});}catch{throw err(503,'Service unavailable. Please try again.');}let data;try{data=await r.json();}catch{data=null;}if(!r.ok){console.error('Upstream failure',new URL(url).hostname,r.status);throw err(r.status===429?429:502,'Service request failed. Please try again or contact support.');}return data;};
const sb=(path,options={})=>j(env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/'+path,{...options,headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Type':'application/json',...options.headers}});
const auth=(path,body)=>j(env.SUPABASE_URL.replace(/\/$/,'')+'/auth/v1/'+path,{method:'POST',headers:{apikey:env.SUPABASE_ANON_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
const rz=(path,options={})=>j('https://api.razorpay.com/v1/'+path,{...options,headers:{Authorization:'Basic '+Buffer.from(env.RAZORPAY_KEY_ID+':'+env.RAZORPAY_KEY_SECRET).toString('base64'),'Content-Type':'application/json',...options.headers}});
const enc=encodeURIComponent;
const cookieName='er_session';
const cookie=(value,maxAge)=>`${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${origin.startsWith('https:')?'; Secure':''}`;
const token=req=>(req.headers.cookie||'').match(/(?:^|;\s*)er_session=([a-f0-9]{64})(?:;|$)/)?.[1];
async function user(req){if(!authOK||!token(req))return null;const rows=await sb('er_ntpc_sessions?select=user_id,email,expires_at&token_hash=eq.'+hash(token(req))+'&expires_at=gt.'+enc(new Date().toISOString())+'&limit=1');return rows?.[0]||null;}
const oauthCookie=(v,age)=>`er_oauth_pkce=${v}; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=${age}${origin.startsWith('https:')?'; Secure':''}`;
const oauthVerifier=req=>(req.headers.cookie||'').match(/(?:^|;\s*)er_oauth_pkce=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
async function createSession(u){const email=emailOf(u.email);assert(u.id,401,'Invalid user');const t=randomBytes(32).toString('hex');await sb('er_ntpc_sessions',{method:'POST',body:JSON.stringify({token_hash:hash(t),user_id:u.id,email,expires_at:new Date(Date.now()+7*86400000).toISOString()})});return cookie(t,7*86400);}
async function access(u){if(preview)return {active:true,preview:true};if(!u||!authOK||(mode==='test'&&!allowTest(u.email)))return {active:false};const rows=await sb('er_ntpc_orders?select=id,expires_at,paid_at&user_id=eq.'+enc(u.user_id)+'&mode=eq.'+mode+'&status=eq.paid&expires_at=gt.'+enc(new Date().toISOString())+'&order=expires_at.desc&limit=1');return rows?.[0]?{active:true,expires_at:rows[0].expires_at}:{active:false};}
async function getOrder(id){if(!/^order_[A-Za-z0-9]+$/.test(id||''))return null;return (await sb('er_ntpc_orders?select=*&id=eq.'+enc(id)+'&mode=eq.'+mode+'&limit=1'))?.[0]||null;}
export function validatePayment(o,p){return !!o&&!!p&&p.order_id===o.id&&p.amount===o.amount&&p.currency==='INR'&&typeof p.id==='string'&&/^pay_[A-Za-z0-9]+$/.test(p.id);}
async function settle(paymentId,expectedOrder){assert(/^pay_[A-Za-z0-9]+$/.test(paymentId||''),400,'Invalid payment ID');const p=await rz('payments/'+paymentId);const o=await getOrder(p.order_id);if(!o)return false;assert(!expectedOrder||expectedOrder===o.id,400,'Order mismatch');assert(validatePayment(o,p),400,'Payment details mismatch');const refunded=p.status==='refunded'||(Number(p.amount_refunded||0)>=o.amount);if(!refunded&&p.status!=='captured')return false;return await sb('rpc/er_ntpc_apply_payment',{method:'POST',body:JSON.stringify({p_order:o.id,p_mode:mode,p_payment:p.id,p_amount:o.amount,p_refunded:refunded})});}
const limits=new Map();function limit(key,max,ms){const now=Date.now();let v=limits.get(key);if(!v||now>v.end){v={n:0,end:now+ms};limits.set(key,v);}v.n++;assert(v.n<=max,429,'Too many requests. Try again later.');if(limits.size>50000)for(const [k,x]of limits)if(x.end<now)limits.delete(k);}
function body(req,max=65536){return new Promise((resolve,reject)=>{let n=0;const a=[];req.on('data',c=>{n+=c.length;if(n>max){reject(err(413,'Request too large'));req.destroy();}else a.push(c);});req.on('end',()=>resolve(Buffer.concat(a)));req.on('error',reject);});}
const parse=b=>{try{return JSON.parse(b.toString('utf8'));}catch{throw err(400,'Invalid JSON');}};
const emailOf=e=>{e=String(e||'').trim().toLowerCase();assert(e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),400,'Enter a valid email');return e;};
const publicConfig=()=>({catalogue:cat,pyqAvailable:pyqOK,preview,paymentMode:mode,checkoutEnabled:payOK,authEnabled:authOK,googleEnabled:googleOK,emailOtpEnabled:otpOK,pricePaise:price,referencePricePaise:referencePrice,accessDays:days,merchant:merchantOK?{name:env.BUSINESS_NAME,address:env.BUSINESS_ADDRESS,email:env.SUPPORT_EMAIL,gstin:env.GSTIN||'',refund:env.REFUND_POLICY}:null,baseUrl:base});
const files={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/styles.css':'styles.css','/hero.webp':'hero.webp','/badge.webp':'badge.webp','/og.webp':'og.webp','/favicon.svg':'favicon.svg'};
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',webp:'image/webp',svg:'image/svg+xml'};
const htmlEsc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
const text=(res,status,content,type='text/plain; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type});res.end(content);};
const configScript=()=>`window.ER_CONFIG=${JSON.stringify(publicConfig()).replace(/</g,'\\u003c')};window.EXAMRADAR_CATALOGUE=window.ER_CONFIG.catalogue;`;
async function handle(req,res){const url=new URL(req.url,origin),p=url.pathname,method=req.method;res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://checkout.razorpay.com https://*.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://*.razorpay.com; connect-src 'self' https://*.razorpay.com; frame-src https://*.razorpay.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://*.razorpay.com");if(prod&&origin.startsWith('https:'))res.setHeader('Strict-Transport-Security','max-age=31536000');
 if(p==='/healthz')return json(res,200,{ok:true});
 if(p==='/robots.txt')return text(res,200,`User-agent: *\n${prod&&yes('LAUNCH_APPROVED')?'Allow: /':'Disallow: /'}\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
 if(p==='/sitemap.xml')return text(res,200,`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${htmlEsc(base)}/</loc></url></urlset>`,'application/xml');
 if(method==='GET'&&p==='/config.js'){res.setHeader('Cache-Control','no-store');return text(res,200,configScript(),types.js);}
 if((method==='GET'||method==='HEAD')&&files[p]){const f=files[p];let b=readFileSync(root+'public/'+f);if(f==='index.html')b=Buffer.from(b.toString().replaceAll('__BASE_URL__',htmlEsc(base)));res.setHeader('Cache-Control',f.endsWith('.webp')?'public, max-age=86400':'no-cache');res.writeHead(200,{'Content-Type':types[f.split('.').pop()]});return res.end(method==='HEAD'?undefined:b);}
 if(!p.startsWith('/api/'))return text(res,404,'Not found');
 if(p==='/api/webhook'&&method==='POST'){assert(keysOK,503,'Webhook not configured');const raw=await body(req,262144);assert(safeEq(hmac(env.RAZORPAY_WEBHOOK_SECRET,raw),req.headers['x-razorpay-signature']),401,'Invalid webhook signature');const e=parse(raw),payment=e.payload?.payment?.entity,refund=e.payload?.refund?.entity;if(['payment.captured','order.paid','payment.refunded','refund.processed'].includes(e.event)){const id=payment?.id||refund?.payment_id;if(id)await settle(id);}return json(res,200,{ok:true});}
 if(method==='POST')assert(req.headers.origin===origin,403,'Invalid request origin');
 if(p==='/api/auth/google/start'&&method==='POST'){
  assert(googleOK,503,'Google sign-in is not configured');limit('google-start',120,60000);
  const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
  const target=new URL(env.SUPABASE_URL.replace(/\/$/,'')+'/auth/v1/authorize');
  target.search=new URLSearchParams({provider:'google',redirect_to:base+'/api/auth/google/callback',code_challenge:challenge,code_challenge_method:'s256',scopes:'email profile',prompt:'select_account'}).toString();
  res.setHeader('Set-Cookie',oauthCookie(verifier,600));return json(res,200,{url:target.toString()});
 }
 if(p==='/api/auth/google/callback'&&method==='GET'){
  const redirect=(ok,session)=>{res.setHeader('Set-Cookie',session?[oauthCookie('',0),session]:oauthCookie('',0));res.writeHead(303,{'Location':base+'/?auth='+ (ok?'success':'error')+'#premium','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();};
  try{assert(googleOK,503,'Google login disabled');const verifier=oauthVerifier(req),code=url.searchParams.get('code');assert(verifier&&code&&code.length<2048&&!url.searchParams.has('error'),400,'Invalid login callback');limit('google-callback',120,60000);
   const a=await auth('token?grant_type=pkce',{auth_code:code,code_verifier:verifier});assert(a?.user?.id&&a.user.email&&a.user.email_confirmed_at,401,'Verified Google email required');
   return redirect(true,await createSession(a.user));
  }catch(e){console.error('Google OAuth callback failed',e.status||500);return redirect(false);}
 }
 if(p==='/api/me'&&method==='GET'){const u=await user(req);return json(res,200,{email:u?.email||null,...await access(u)});}
 if(p==='/api/otp'&&method==='POST'){assert(otpOK,503,'Email sign-in is not configured');const {email:input}=parse(await body(req)),email=emailOf(input);limit('otp-email:'+email,3,10*60000);limit('otp-global',60,60000);await auth('otp',{email,create_user:true});return json(res,200,{ok:true});}
 if(p==='/api/verify-otp'&&method==='POST'){assert(otpOK,503,'Email sign-in is not configured');const b=parse(await body(req)),email=emailOf(b.email),code=String(b.code||'');assert(/^\d{6,8}$/.test(code),400,'Enter the code from your email');limit('verify:'+email,10,10*60000);limit('verify-global',120,60000);const a=await auth('verify',{email,token:code,type:'email'});assert(a?.user?.id&&a.user.email?.toLowerCase()===email,401,'Invalid verification');const t=randomBytes(32).toString('hex');await sb('er_ntpc_sessions',{method:'POST',body:JSON.stringify({token_hash:hash(t),user_id:a.user.id,email,expires_at:new Date(Date.now()+7*86400000).toISOString()})});res.setHeader('Set-Cookie',cookie(t,7*86400));return json(res,200,{email,...await access({user_id:a.user.id,email})});}
 if(p==='/api/logout'&&method==='POST'){if(authOK&&token(req))await sb('er_ntpc_sessions?token_hash=eq.'+hash(token(req)),{method:'DELETE'});res.setHeader('Set-Cookie',cookie('',0));return json(res,200,{ok:true});}
 if(p==='/api/order'&&method==='POST'){assert(payOK,503,'Checkout is not enabled');const u=await user(req);assert(u,401,'Sign in first');assert(mode!=='test'||allowTest(u.email),403,'Test checkout is restricted to approved testers');assert(!(await access(u)).active,409,'Your access is already active');const consent=parse(await body(req));assert(consent.acceptedTerms===true,400,'Accept purchase terms');limit('order:'+u.user_id,5,60000);const order=await rz('orders',{method:'POST',body:JSON.stringify({amount:price,currency:'INR',receipt:'ntpc_'+randomBytes(12).toString('hex'),notes:{product:'NTPC Target Series',mode}})});assert(order.amount===price&&order.currency==='INR',502,'Order amount mismatch');await sb('er_ntpc_orders',{method:'POST',body:JSON.stringify({id:order.id,user_id:u.user_id,mode,amount:price,currency:'INR',access_days:days,terms_version:'2026-12-v1'})});return json(res,200,{orderId:order.id,keyId:env.RAZORPAY_KEY_ID,amount:price,currency:'INR',email:u.email,mode});}
 if(p==='/api/verify-payment'&&method==='POST'){assert(keysOK&&authOK,503,'Payment service unavailable');const u=await user(req);assert(u,401,'Sign in first');const b=parse(await body(req)),o=await getOrder(b.razorpay_order_id);assert(o&&o.user_id===u.user_id,404,'Order not found');assert(safeEq(hmac(env.RAZORPAY_KEY_SECRET,o.id+'|'+b.razorpay_payment_id),b.razorpay_signature),400,'Invalid payment signature');await settle(b.razorpay_payment_id,o.id);return json(res,200,await access(u));}
 if(p==='/api/orders'&&method==='GET'){const u=await user(req);assert(u,401,'Sign in first');return json(res,200,await sb('er_ntpc_orders?select=id,amount,status,created_at,paid_at,expires_at&user_id=eq.'+enc(u.user_id)+'&mode=eq.'+mode+'&order=created_at.desc&limit=30'));}
 if(p==='/api/reconcile'&&method==='POST'){assert(keysOK&&authOK,503,'Payment service unavailable');const u=await user(req);assert(u,401,'Sign in first');const b=parse(await body(req)),o=await getOrder(b.orderId);assert(o&&o.user_id===u.user_id,404,'Order not found');limit('reconcile:'+u.user_id,10,60000);const ps=await rz('orders/'+o.id+'/payments');for(const q of ps.items||[])if(['captured','refunded'].includes(q.status))await settle(q.id,o.id);return json(res,200,await access(u));}
 const pm=p.match(/^\/api\/papers\/([a-z0-9-]+)$/);if(pm&&method==='GET'){const paper=papers.get(pm[1]);assert(paper,404,'Unknown paper');if(paper.premium){assert((await access(await user(req))).active,403,'Unlock the Target Series to access this test');}else assert(pyqOK,403,'PYQ library awaiting redistribution approval');return json(res,200,JSON.parse(readFileSync(root+'private/papers/'+paper.id+'.json','utf8')));}
 return json(res,404,{error:'Not found'});
}
export const server=http.createServer((req,res)=>handle(req,res).catch(e=>{if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Unexpected server error'});else res.end();if(!e.status)console.error('Server error',e.message);}));
if(process.argv[1]===fileURLToPath(import.meta.url)){if(prod&&preview)throw Error('Preview must not run in production');server.listen(Number(env.PORT||3000),preview?'127.0.0.1':'0.0.0.0',()=>console.log(`ExamRadar running: mode=${mode}, checkout=${payOK}, pyqs=${pyqOK}, localPreview=${preview}`));}
