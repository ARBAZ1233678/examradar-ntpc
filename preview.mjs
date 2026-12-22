// Always starts an owner-only loopback preview. No account services or payment are enabled.
Object.assign(process.env,{NODE_ENV:'development',LOCAL_PREVIEW:'true',PUBLIC_BASE_URL:'http://localhost:3000',PORT:'3000',PAYMENT_MODE:'test'});
const {server}=await import('./server.mjs');server.listen(3000,'127.0.0.1',()=>console.log('Owner preview: http://localhost:3000 (no checkout)'));
