// Monitor Kotłownia 1.4 — szybki monitoring
var hosts={}, state={}, misses={}, hits={}, addresses=[];
for(var i=1;i<=254;i++)addresses.push("192.168.2."+i);
function refresh(){
 var rows=JSON.parse(leases());
 rows.forEach(function(r){
  if(/^192\.168\.2\.\d+$/.test(r.address||"")){
   var oct=Number(r.address.split(".")[3]);
   if(oct>=1&&oct<=254)hosts[r.address]={name:r["host-name"]||r.comment||"Brak nazwy",mac:r["mac-address"]||""};
  }
 });
}
function label(ip){var h=hosts[ip]||{name:"Brak nazwy",mac:""};return h.name+" | "+ip+(h.mac?" | "+h.mac:"");}
function probe(list){
 var result={};
 if(list.length)JSON.parse(scan(JSON.stringify(list))).forEach(function(ip){result[ip]=true;});
 return result;
}
function countHits(p){Object.keys(p).forEach(function(ip){hits[ip]=(hits[ip]||0)+1;});}
emit("Monitor 1.4 | szybki monitoring");
emit("DHCP: pobieranie nazw...");
refresh();
emit("BAZA: wykrywanie urządzeń w podsieci...");
var first=probe(addresses);countHits(first);
var candidates=Object.keys(first);
Object.keys(hosts).forEach(function(ip){if(!first[ip])candidates.push(ip);});
emit("BAZA 1/3: "+Object.keys(first).length+" odpowiedzi.");
for(var n=2;n<=3&&active();n++){
 var p=probe(candidates);countHits(p);
 emit("BAZA "+n+"/3: "+Object.keys(p).length+" odpowiedzi.");
}
Object.keys(hits).forEach(function(ip){if(hits[ip]>=2)state[ip]=true;});
var tracked=Object.keys(state);
if(active()&&!tracked.length)throw Error("Brak stabilnych hostów. Sprawdź Wi-Fi.");
if(active())emit("GOTOWY: "+tracked.length+" urządzeń. Możesz odłączać przewody.");
var gateway="192.168.2.1";
var gatewayKnown=Object.prototype.hasOwnProperty.call(state,gateway);
var lastSummary=0,lastRefresh=Date.now(),lostGateway=false,gatewayMisses=0;
var emptyScans=0,networkUnknown=false;
while(active()){
 var started=Date.now();
 var present=probe(tracked);
 if(!active())break;
 var responding=Object.keys(present).length;
 // Brak jakiejkolwiek odpowiedzi nie pozwala rozróżnić utraty Wi-Fi od odcięcia segmentu.
 if(responding===0){
  emptyScans++;
  tracked.forEach(function(ip){misses[ip]=0;});
  gatewayMisses=0;
  if(emptyScans>=3&&!networkUnknown){
   emit("UWAGA: żaden host nie odpowiada. Stan sieci nieznany — nadal skanuję.");
   networkUnknown=true;
  }
  sleep(500);continue;
 }
 emptyScans=0;
 if(networkUnknown){
  emit("POŁĄCZENIE: urządzenia znów odpowiadają. Kontynuuję monitoring.");
  networkUnknown=false;
 }
 // Utrata bramy nie oznacza utraty lokalnego połączenia z pozostałymi hostami.
 if(gatewayKnown){
  if(present[gateway]){
   gatewayMisses=0;
   if(lostGateway){
    emit("POŁĄCZENIE: Kotłownia ponownie dostępna.");
    lostGateway=false;
   }
  }else{
   gatewayMisses++;
   if(gatewayMisses>=3&&!lostGateway){
    emit("UWAGA: Kotłownia niedostępna z telefonu. Nadal skanuję lokalne urządzenia.");
    lostGateway=true;
   }
  }
 }
 var online=0,pending=0,offline=0;
 tracked.forEach(function(ip){
  if(present[ip]){
   misses[ip]=0;
   if(!state[ip]){state[ip]=true;emit("PODŁĄCZYŁEŚ: "+label(ip));}
   online++;
  }else if(state[ip]){
   misses[ip]=(misses[ip]||0)+1;
   var threshold=ip===gateway?3:2;
   if(misses[ip]>=threshold){state[ip]=false;offline++;emit("ODŁĄCZYŁEŚ: "+label(ip));}
   else pending++;
  }else offline++;
 });
 if(Date.now()-lastSummary>=5000){
  emit("STAN: "+online+"/"+tracked.length+" online | "+offline+" offline"+(pending?" | "+pending+" do potwierdzenia":"")+(lostGateway?" | bez Kotłowni":"")+" | skan "+((Date.now()-started)/1000).toFixed(1)+" s");
  lastSummary=Date.now();
 }
 // Zachowaj ostatnie znane nazwy DHCP, gdy dostęp do routera został odcięty.
 if((!gatewayKnown||present[gateway])&&Date.now()-lastRefresh>=60000){
  try{refresh();}catch(e){emit("UWAGA: nie udało się odświeżyć DHCP.");}
  lastRefresh=Date.now();
 }
 sleep(300);
}
