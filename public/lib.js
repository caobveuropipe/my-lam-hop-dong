var D=['không','một','hai','ba','bốn','năm','sáu','bảy','tám','chín'];
function read3(n,full){var tr=Math.floor(n/100),ch=Math.floor(n/10)%10,dv=n%10,s=[];
 if(tr||full)s.push(D[tr]+' trăm');
 if(ch>1){s.push(D[ch]+' mươi');if(dv==1)s.push('mốt');else if(dv==4)s.push('tư');else if(dv==5)s.push('lăm');else if(dv)s.push(D[dv]);}
 else if(ch==1){s.push('mười');if(dv==5)s.push('lăm');else if(dv)s.push(D[dv]);}
 else if(dv){if(tr||full)s.push('linh');s.push(D[dv]);}
 return s.join(' ');}
function soThanhChu(n){n=Math.floor(Number(n));if(!n)return 'Không đồng';
 var u=['',' nghìn',' triệu',' tỷ',' nghìn tỷ'],p=[],o=[];
 while(n>0){p.push(n%1000);n=Math.floor(n/1000);}
 for(var i=p.length-1;i>=0;i--){if(!p[i])continue;var full=i<p.length-1;o.push(read3(p[i],full)+u[i]);}
 var s=o.join(' ').trim();return s.charAt(0).toUpperCase()+s.slice(1)+' đồng';}
function fmtVnd(n){return String(Math.floor(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g,'.');}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
async function fillContract(JSZipLib,tplBytes,d){
 d=Object.assign({},d);var phi=Math.floor(Number(d.PHI_SO));
 d.PHI=fmtVnd(phi);d.PHI_CHU=soThanhChu(phi);d.A_TEN=String(d.A_TEN).toUpperCase();
 var tu=Number(String(d.TU_PCT||'').replace(/\D/g,''))||0,l1=Number(String(d.L1_PCT||'').replace(/\D/g,''))||0;
 d.TU_PCT=String(tu);d.L1_PCT=String(l1);d.LUYKE_PCT=String(tu+l1);
 var zip=await JSZipLib.loadAsync(tplBytes);var x=await zip.file('word/document.xml').async('string');
 x=x.replace(/\{\{(\w+)\}\}/g,function(m,k){return esc(d[k]===undefined?'':d[k]);});
 zip.file('word/document.xml',x);
 return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});}
if(typeof module!=='undefined')module.exports={soThanhChu,fillContract,fmtVnd};
