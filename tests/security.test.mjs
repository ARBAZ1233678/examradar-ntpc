import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
const origin='https://ntpc.test.invalid';
Object.assign(process.env,{NODE_ENV:'production',GOOGLE_AUTH_ENABLED:'true',EMAIL_OTP_ENABLED:'true',PUBLIC_BASE_URL:origin,LOCAL_PREVIEW:'true',SUPABASE_URL:'https://testproject.supabase.co',SUPABASE_ANON_KEY:'unit-anon',SUPABASE_SERVICE_ROLE_KEY:'unit-service',PAYMENT_MODE:'test',RAZORPAY_KEY_ID:'rzp_test_unit',RAZORPAY_KEY_SECRET:'unit-secret',RAZORPAY_WEBHOOK_SECRET:'unit-webhook-secret-1234567890',BUSINESS_NAME:'Unit Test Merchant',BUSINESS_ADDRESS:'Test address',SUPPORT_EMAIL:'owner@test.invalid',REFUND_POLICY:'Refund test policy',TEST_EMAILS:'a@test.invalid,b@test.invalid',PYQ_REUSE_APPROVED:'false'});
const nativeFetch=global.fetch;let sessions=[],orders=[],payments={},oauthVerifier='';
const respond=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
global.fetch=async(url,opt={})=>{const u=new URL(url);if(u.hostname==='127.0.0.1')return nativeFetch(url,opt);const b=opt.body?JSON.parse(opt.body):null;const method=opt.method||'GET';
 if(u.hostname==='testproject.supabase.co'){
  if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='pkce'){if(b.auth_code!=='test-oauth-code'||b.code_verifier!==oauthVerifier)return respond({},400);return respond({user:{id:'00000000-0000-4000-8000-000000000001',email:'a@test.invalid',email_confirmed_at:'2026-12-21T00:00:00Z'}});}
  if(u.pathname==='/auth/v1/otp')return respond({});
  if(u.pathname==='/auth/v1/verify')return respond({user:{id:b.email.startsWith('a')?'00000000-0000-4000-8000-000000000001':'00000000-0000-4000-8000-000000000002',email:b.email}});
  const match=(key)=>u.searchParams.get(key)?.slice(3);
  if(u.pathname.endsWith('/er_ntpc_sessions')){if(method==='POST'){sessions.push(b);return respond({});}if(method==='DELETE'){sessions=sessions.filter(x=>x.token_hash!==match('token_hash'));return respond({});}return respond(sessions.filter(x=>x.token_hash===match('token_hash')));}
  if(u.pathname.endsWith('/er_ntpc_orders')){if(method==='POST'){orders.push({...b,status:'created'});return respond({});}return respond(orders.filter(x=>(!match('id')||x.id===match('id'))&&(!match('user_id')||x.user_id===match('user_id'))&&(!match('mode')||x.mode===match('mode'))&&(!match('status')||x.status===match('status'))));}
  if(u.pathname.endsWith('/rpc/er_ntpc_apply_payment')){const o=orders.find(x=>x.id===b.p_order&&x.mode===b.p_mode&&x.amount===b.p_amount);if(!o||(!b.p_refunded&&o.status==='refunded'))return respond(false);o.status=b.p_refunded?'refunded':'paid';o.expires_at||='2099-01-01T00:00:00Z';o.payment_id=b.p_payment;return respond(true);}
 }
 if(u.hostname==='api.razorpay.com'){
  if(u.pathname==='/v1/orders'&&method==='POST')return respond({id:'order_Test'+(orders.length+1),amount:b.amount,currency:b.currency});
  if(u.pathname.startsWith('/v1/payments/'))return respond(payments[u.pathname.split('/').at(-1)]);
 }
 throw Error('Unexpected upstream '+url);
};
const {server}=await import('../server.mjs');await new Promise(r=>server.listen(0,'127.0.0.1',r));const local='http://127.0.0.1:'+server.address().port;
const call=(path,{body,cookie,headers={},redirect='follow'}={})=>nativeFetch(local+path,{redirect,method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
const sign=(secret,s)=>createHmac('sha256',secret).update(s).digest('hex');
test('production gates, verified checkout, refund and access control',async()=>{try{
 assert.equal((await call('/api/papers/premium-01')).status,403);assert.equal((await call('/api/papers/2026-01')).status,403);assert.equal((await call('/private/papers/premium-01.json')).status,404);assert.equal((await call('/.env')).status,404);assert.equal((await call('/api/order',{body:{},headers:{Origin:'https://evil.invalid'}})).status,403);
 const config=await(await call('/config.js')).text();assert(!config.includes('unit-service'));assert(!config.includes('unit-secret'));assert(config.includes('"preview":false'));assert(!config.includes('"answer":'));assert(config.includes('"pricePaise":14900'));assert(config.includes('"referencePricePaise":29900'));assert(config.includes('"accessDays":90'));
 const missing=await call('/api/auth/google/callback?code=test-oauth-code',{redirect:'manual'});assert.equal(missing.status,303);assert(missing.headers.get('location').includes('auth=error'));
 assert.equal((await call('/api/auth/google/start',{body:{},headers:{Origin:'https://evil.invalid'}})).status,403);
 const start=await call('/api/auth/google/start',{body:{}});assert.equal(start.status,200);const pkce=start.headers.get('set-cookie');assert(pkce.includes('HttpOnly')&&pkce.includes('Secure')&&pkce.includes('SameSite=Lax'));oauthVerifier=pkce.split(';')[0].split('=')[1];const target=new URL((await start.json()).url);assert.equal(target.hostname,'testproject.supabase.co');assert.equal(target.searchParams.get('provider'),'google');assert.equal(target.searchParams.get('redirect_to'),origin+'/api/auth/google/callback');assert.equal(target.searchParams.get('code_challenge'),createHash('sha256').update(oauthVerifier).digest('base64url'));
 const wrong=await call('/api/auth/google/callback?code=wrong',{cookie:pkce.split(';')[0],redirect:'manual'});assert(wrong.headers.get('location').includes('auth=error'));
 const callback=await call('/api/auth/google/callback?code=test-oauth-code',{cookie:pkce.split(';')[0],redirect:'manual'});assert.equal(callback.status,303);assert(callback.headers.get('location').includes('auth=success'));const googleSession=callback.headers.getSetCookie().find(v=>v.startsWith('er_session='));assert(googleSession.includes('HttpOnly')&&googleSession.includes('Secure'));const gc=googleSession.split(';')[0];assert.equal((await(await call('/api/me',{cookie:gc})).json()).email,'a@test.invalid');assert.equal((await call('/api/papers/premium-01',{cookie:gc})).status,403);
 const login=async email=>{assert.equal((await call('/api/otp',{body:{email}})).status,200);const r=await call('/api/verify-otp',{body:{email,code:'123456'}});assert.equal(r.status,200);const c=r.headers.get('set-cookie');assert(c.includes('HttpOnly')&&c.includes('Secure'));return c.split(';')[0];};
 const a=await login('a@test.invalid'),b=await login('b@test.invalid');assert.equal((await call('/api/papers/premium-01',{cookie:a})).status,403);
 const o=await(await call('/api/order',{cookie:a,body:{amount:1,acceptedTerms:true}})).json();assert.equal(o.amount,14900);assert.equal(orders.at(-1).access_days,90);const pay={id:'pay_Test1',order_id:o.orderId,amount:o.amount,currency:'INR',status:'captured',amount_refunded:0};payments[pay.id]=pay;
 const proof={razorpay_order_id:o.orderId,razorpay_payment_id:pay.id,razorpay_signature:sign('unit-secret',o.orderId+'|'+pay.id)};
 assert.equal((await call('/api/verify-payment',{cookie:b,body:proof})).status,404);assert.equal((await call('/api/verify-payment',{cookie:a,body:{...proof,razorpay_signature:'bad'}})).status,400);
 pay.status='authorized';assert.equal((await(await call('/api/verify-payment',{cookie:a,body:proof})).json()).active,false);pay.status='captured';pay.amount=1;assert.equal((await call('/api/verify-payment',{cookie:a,body:proof})).status,400);pay.amount=o.amount;
 assert.equal((await(await call('/api/verify-payment',{cookie:a,body:proof})).json()).active,true);assert.equal((await(await call('/api/papers/premium-01',{cookie:a})).json()).length,100);assert.equal((await call('/api/papers/premium-01',{cookie:b})).status,403);
 const event={event:'refund.processed',payload:{refund:{entity:{payment_id:pay.id}}}};pay.status='refunded';pay.amount_refunded=o.amount;assert.equal((await call('/api/webhook',{body:event,headers:{'x-razorpay-signature':'fake'}})).status,401);assert.equal((await call('/api/webhook',{body:event,headers:{'x-razorpay-signature':sign(process.env.RAZORPAY_WEBHOOK_SECRET,JSON.stringify(event))}})).status,200);assert.equal((await call('/api/papers/premium-01',{cookie:a})).status,403);pay.status='captured';pay.amount_refunded=0;await call('/api/verify-payment',{cookie:a,body:proof});assert.equal((await call('/api/papers/premium-01',{cookie:a})).status,403);
 await call('/api/logout',{cookie:a,body:{}});assert.equal((await(await call('/api/me',{cookie:a})).json()).email,null);
 }finally{await new Promise(r=>server.close(r));global.fetch=nativeFetch;}});
