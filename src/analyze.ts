const NOTES=['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const CAM_MINOR=['5A','12A','7A','2A','9A','4A','11A','6A','1A','8A','3A','10A'];
const CAM_MAJOR=['8B','3B','10B','5B','12B','7B','2B','9B','4B','11B','6B','1B'];
export type Analysis={bpm:number;key:string;camelot:string;duration:number;confidence:number};
export async function analyze(file:Blob):Promise<Analysis>{
 const Ctx=window.AudioContext||((window as any).webkitAudioContext); const ctx=new Ctx();
 const buf=await ctx.decodeAudioData(await file.arrayBuffer()); await ctx.close();
 const sr=buf.sampleRate, n=buf.length, mono=new Float32Array(n);
 for(let c=0;c<buf.numberOfChannels;c++){const d=buf.getChannelData(c);for(let i=0;i<n;i++)mono[i]+=d[i]/buf.numberOfChannels;}
 // Onset envelope using short-window energy differences, then autocorrelation over 40–220 BPM.
 const hop=256, win=1024, env:number[]=[]; let prev=0;
 for(let p=0;p+win<n;p+=hop){let e=0;for(let j=0;j<win;j+=4)e+=mono[p+j]*mono[p+j];e=Math.sqrt(e/(win/4));env.push(Math.max(0,e-prev));prev=e;}
 const minLag=Math.max(1,Math.floor(60*sr/(220*hop))),maxLag=Math.min(env.length-2,Math.ceil(60*sr/(40*hop)));
 let best=minLag,score=-1;
 for(let lag=minLag;lag<=maxLag;lag++){let s=0,a=0,b=0;for(let i=lag;i<env.length;i++){s+=env[i]*env[i-lag];a+=env[i]*env[i];b+=env[i-lag]*env[i-lag];}const v=s/Math.sqrt((a*b)||1);if(v>score){score=v;best=lag;}}
 let bpm=60*sr/(best*hop); if(bpm<70)bpm*=2;if(bpm>180)bpm/=2;
 // Lightweight chroma estimate from spectral energy around equal-tempered pitch classes.
 const fftSize=8192, step=4096, chroma=new Float64Array(12), hann=new Float64Array(fftSize);
 for(let i=0;i<fftSize;i++)hann[i]=0.5-0.5*Math.cos(2*Math.PI*i/(fftSize-1));
 const frames=Math.min(24,Math.max(1,Math.floor((n-fftSize)/step)));
 for(let f=0;f<frames;f++){const start=Math.min(Math.max(0,Math.floor((n-fftSize)*f/Math.max(1,frames-1))),n-fftSize);for(let k=1;k<fftSize/2;k++){let re=0,im=0;for(let j=0;j<fftSize;j+=8){const x=mono[start+j]*hann[j];const a=2*Math.PI*k*j/fftSize;re+=x*Math.cos(a);im-=x*Math.sin(a);}const hz=k*sr/fftSize;if(hz<55||hz>3000)continue;const midi=Math.round(69+12*Math.log2(hz/440));chroma[((midi%12)+12)%12]+=Math.sqrt(re*re+im*im);}}
 const major=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],minor=[6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
 const corr=(profile:number[],shift:number)=>{let x=0,y=0,xx=0,yy=0,xy=0;for(let i=0;i<12;i++){const a=chroma[i],b=profile[(i-shift+12)%12];x+=a;y+=b;xx+=a*a;yy+=b*b;xy+=a*b;}return (xy-x*y/12)/Math.sqrt((xx-x*x/12)*(yy-y*y/12)||1);};
 let top={v:-Infinity,root:0,minor:false};for(let r=0;r<12;r++){for(const m of [false,true]){const v=corr(m?minor:major,r);if(v>top.v)top={v,root:r,minor:m};}}
 const key=NOTES[top.root]+(top.minor?' menor':' mayor'), camelot=(top.minor?CAM_MINOR:CAM_MAJOR)[top.root];
 return {bpm:Number(bpm.toFixed(2)),key,camelot,duration:buf.duration,confidence:Math.max(20,Math.min(95,Math.round(score*100))),};
}