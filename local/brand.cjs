const sharp=require('sharp'),fs=require('fs')
;(async()=>{
const icon='../brand/master.png'
for(const [f,n] of [['public/apple-touch-icon.png',180],['public/icon.png',192],['desktop/tray.png',64]])await sharp(icon).resize(n,n).png().toFile(f)
await sharp(icon).resize(1024,1024).jpeg({quality:93}).toFile('public/og-share.jpg')
const sizes=[16,32,48,64,128,256],h=Buffer.alloc(6+sizes.length*16);h[2]=1;h[4]=sizes.length
let out=[h],ptr=h.length
for(let [i,n] of sizes.entries()){
const v=await sharp(icon).resize(n,n).png().toBuffer(),j=6+i*16
h[j]=h[j+1]=n%256;h[j+4]=1;h[j+6]=32;h.writeUInt32LE(v.length,j+8);h.writeUInt32LE(ptr,j+12)
ptr+=v.length;out.push(v)
}
for(const f of ['public/favicon.ico','src/app/favicon.ico','desktop/build/icon.ico'])fs.writeFileSync(f,Buffer.concat(out))
})()