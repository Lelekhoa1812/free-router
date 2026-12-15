"use client";
import {useEffect,useState} from "react";
import {ArrowRight,Check,Clipboard,Database,KeyRound,Radio,ShieldCheck} from "lucide-react";
export function SetupChecklist(){
  const [data,setData]=useState<any>(null);
  const [key,setKey]=useState("");
  const [baseUrl, setBaseUrl] = useState<string>("");
  const [creating, setCreating] = useState(false);

  useEffect(()=>{
    void fetch("/api/admin/dependencies",{cache:"no-store"}).then(r=>r.json()).then(setData)
  },[]);

  // Fetch base URL from public config API
  useEffect(() => {
    async function fetchBaseUrl() {
      try {
        const response = await fetch("/api/public/config", { cache: "no-store" });
        if (response.ok) {
          const data = await response.json();
          if (data.baseUrl) {
            setBaseUrl(data.baseUrl.replace(/\/$/, "") + "/v1");
          }
        }
      } catch {
        // Ignore errors
      }
    }
    fetchBaseUrl();
  }, []);

  const steps=[{title:"Environment variables",detail:"Provider keys are read from server-only environment variables; blank slots are skipped. SMTP delivery must be configured to send sign-in passwords. The first authorized user is bootstrapped when SMTP_USER requests a sign-in email; IMAP settings are optional and unused.",ok:Boolean(data?.configuration?.mongo&&data?.configuration?.smtp)},{title:"MongoDB connectivity",detail:"FreeRouter checks live dependency connectivity without displaying connection values.",ok:Boolean(data?.checks?.mongo)},{title:"Provider credentials",detail:"Credential health warms on real traffic or an explicit authentication retest.",ok:false},{title:"Create your first client key",detail:"Generate a scoped sk-fr key and copy it once.",ok:false},{title:"Connect a client",detail:`Set the OpenAI base URL to ${baseUrl || "https://your-deployment.vercel.app/v1"} and select fr-auto or fr-code.`,ok:false}];
  
  return (
    <main className="setup-wrap">
      <div className="setup-head">
        <div>
          <div className="eyebrow">FREEROUTER · INITIAL SETUP</div>
          <h1>Bring your gateway online</h1>
          <p className="muted">A resumable setup checklist for your first deployment.</p>
        </div>
        <a className="button" href="/">Open dashboard <ArrowRight size={14}/></a>
      </div>
      <section className="panel setup-panel">
        {steps.map((s,i)=><div className="setup-step" key={s.title}>
          <div className={`setup-check ${s.ok?"done":""}`}>{s.ok?<Check size={15}/>:i+1}</div>
          <div className="setup-copy"><b>{s.title}</b><span>{s.detail}</span></div>
          {i===3&&!key&&<button className="button small-button" disabled={creating} onClick={async()=>{
            setCreating(true);
            try {
              const idempotencyKey=`fr-create-${Date.now()}-${Math.random().toString(36).slice(2)}`;
              const r=await fetch("/api/admin/keys",{method:"POST",headers:{"content-type":"application/json","idempotency-key":idempotencyKey},body:JSON.stringify({name:"First client key",scopes:["chat","responses","decisions"],models:["*"]})});
              if(r.ok){
                const x=await r.json();
                setKey(x.key||"");
              }
            } finally {
              setCreating(false);
            }
          }}>
            <KeyRound size={14}/> {creating?"Creating…":"Create key"}
          </button>}
          {i===2&&<a className="button small-button" href="/?tab=Providers"><Radio size={14}/> Review providers</a>}
        </div>)}
        {key&&<div className="setup-secret"><b>Copy your new API key. It will only be shown here once.</b><code>{key}</code><button className="button" onClick={()=>navigator.clipboard.writeText(key)}><Clipboard size={14}/> Copy key</button></div>}
      </section>
      <section className="panel setup-note"><Database size={17}/><span>MongoDB is the only durable database. Operational records are retained on bounded schedules; production storage-pressure controls remain under implementation.</span></section>
      <section className="panel setup-note"><ShieldCheck size={17}/><span>Do not place provider secrets or client keys in screenshots, source files, browser local storage, or Git.</span></section>
    </main>
  );
}