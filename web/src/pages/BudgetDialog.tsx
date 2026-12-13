import {useEffect,useRef,useState,type ReactNode} from "react";
import {Modal, DataTable, LoadingState, ErrorState,type User} from "../components";
import {Usage} from "../components/BudgetSummary";
import {dateText,won,HelpTooltip,labelFor} from "../components/Guidance";
import {EditForm,type Field} from "./Forms";
import {request,mutate} from "../api";
import "./budget-dialog.css";

type Row=Record<string,string|number|null>;
type Entry="지출 신청"|"수입 등록";
type Props={user:User;initial?:Row;choices:Row[];entry:Entry|null;fields:Field[];onClose:()=>void;onRefresh:()=>void};
type Result={budget:Row;transactions:Row[]};
const expense=(r:Row)=>r.TRANSACTION_TYPE==="EXPENSE";
const amount=(r:Row)=>expense(r)?r.EXPENSE_AMOUNT:r.INCOME_AMOUNT;
function state(r:Row){
 switch(r.APPROVAL_STATUS){
 case "PENDING":return expense(r)?"승인 대기":"입금 대기";
 case "RECEIVED":return "입금 완료";
 case "APPROVED":return r.PAYMENT_STATUS==="PAID"?"지급 완료":r.PAYMENT_STATUS==="UNPAID"?"지급 대기":"지급 기록 없음";
 case "REJECTED":return "반려";
 case "CANCELLED":return "취소";
 default:return "상태 미확인";
 }
}
const waiting=["승인 대기","지급 대기","입금 대기"];
const total=(list:Row[])=>list.reduce((n,r)=>n+Number(amount(r)),0);
function Stat({name,children}:{name:string;children:ReactNode}){
 return <div><dt>{name} <HelpTooltip term={name}/></dt><dd>{children}</dd></div>
}
function History({budget,tx}:{budget:string;tx:Row}){
 const [events,set]=useState<Row[]>(),[error,fail]=useState("");
 useEffect(()=>{let live=true;
 request<{items:Row[]}>("/budgets/"+budget+"/transactions/"+tx.TRANSACTION_ID+"/history")
 .then(r=>live&&set(r.items)).catch(e=>live&&fail(e.message));return()=>{live=false}
 },[budget,tx]);
 const actions:Record<string,string>={SUBMIT:expense(tx)?"지출 신청":"수입 등록",APPROVED:"승인 완료",PAID:"지급 완료",RECEIVED:"입금 완료",REJECTED:"반려",CANCELLED:"취소"};
 return <section><h3>처리 이력</h3>{error?<p role="alert">{error}</p>:!events?<LoadingState/>:<ol className="tx-events">{events.map((e,i)=><li key={i}><time>{e.EVENT_TIME?dateText(e.EVENT_TIME,true):"일시 기록 없음"}</time><strong>{actions[String(e.ACTION_TYPE)]}</strong><span>{e.ACTOR_NAME??"담당자 기록 없음"}</span><span>{e.REASON}</span></li>)}</ol>}</section>
}
const initialFilters={type:"전체",status:"전체",from:"",to:"",q:""};
export function BudgetDialog({user,initial,choices,entry,fields,onClose,onRefresh}:Props){
 const [id,setId]=useState(String(initial?.PROJECT_BUDGET_ID??""));
 const [data,setData]=useState<Result>(),[version,refresh]=useState(0),[error,fail]=useState("");
 const [mode,change]=useState<Entry|null>(entry),[busy,lock]=useState(false),[raw,setRaw]=useState("");
 const [tx,select]=useState<Row|null>(null),[action,confirm]=useState(""),[reason,setReason]=useState("");
 const [notice,say]=useState(""),[added,setAdded]=useState("");
 const [draft,edit]=useState(initialFilters),[search,apply]=useState(initialFilters),[quick,filter]=useState("전체");
 const panel=useRef<HTMLDivElement>(null);
 const can=(p:string)=>user.permissions.includes(p);
 useEffect(()=>{let live=true;
 if(id)request<Result>("/budgets/"+id+"/transactions").then(r=>{if(live)setData(r)}).catch(e=>live&&fail(e.message));
 return()=>{live=false}},[id,version]);
 useEffect(()=>{panel.current?.scrollTo(0,0);panel.current?.focus({preventScroll:true})},[mode,tx]);
 const b={...(entry?choices.find(r=>String(r.PROJECT_BUDGET_ID)===id):initial),...data?.budget};
 const list=data?.transactions??[];
 const pending=list.filter(r=>state(r)==="승인 대기");
 const submitting=mode==="지출 신청";
 const title=String(b.BUDGET_NAME??b.ITEM_NAME??"예산");
 function back(){
 if(busy)return;
 if(action){confirm("");setReason("");fail("");return}
 if(tx){select(null);fail("");return}
 if(mode&&!entry){change(null);setRaw("");return}
 onClose();
 }
 function saved(message:string,created=""){
 say(message);setAdded(created);change(null);setRaw("");select(null);confirm("");setReason("");fail("");
 setData(undefined);refresh(v=>v+1);onRefresh()
 }
 const actions:string[]=[];
 if(tx&&expense(tx)&&can("EXPENSE_PROCESS")){
 if(tx.APPROVAL_STATUS==="PENDING")actions.push("승인","반려");
 if(tx.APPROVAL_STATUS==="APPROVED"&&["UNPAID","UNTRACKED"].includes(String(tx.PAYMENT_STATUS)))actions.push("지급 완료")
 }
 if(tx&&!expense(tx)&&state(tx)==="입금 대기"&&can("BUDGET_MANAGE"))actions.push("입금 완료");
 async function process(){
 if(!tx||busy||!actions.includes(action)||(action==="반려"&&!reason.trim()))return;
 const paths:Record<string,string>={"승인":"approve","반려":"reject","지급 완료":"pay","입금 완료":"receive"};
 lock(true);fail("");
 try{await mutate((expense(tx)?"/expenses/":"/incomes/")+String(tx.TRANSACTION_ID).slice(4)+"/"+paths[action],"POST",{reason:reason.trim()||action+" 확인"});
 saved(action+" 처리했습니다.")}
 catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 const incomeFields:Field[]=[
 {name:"incomeDate",label:"입금일",type:"date",value:new Date().toLocaleDateString("sv-SE")},
 {name:"type",label:"수입 유형",maxLength:50},{name:"description",label:"수입 내용",multiline:true,maxLength:500}];
 const balance=<dl className="tx-grid">{["배정 예산","승인 지출","남은 예산"].map((name,i)=><Stat name={name} key={name}>{won(b[["CURRENT_AMOUNT","APPROVED_EXPENSE","BUDGET_BALANCE"][i]])}</Stat>)}<Stat name="예산 집행률"><Usage row={b}/></Stat>
 <Stat name="승인 대기">{won(total(pending))}</Stat><Stat name="추가 신청 가능 금액">{won(b.AVAILABLE_LIMIT)}</Stat></dl>;
 const rows=list;
 return <Modal open title={mode??(tx?"거래 상세":title+" 상세")} onClose={back}>
 <div className="budget-dialog" ref={panel} tabIndex={-1} role="region" aria-label={title+" 거래 상세"}>
 {entry&&mode&&<label>예산<select disabled={busy} value={id} onChange={e=>{setData(undefined);fail("");setId(e.target.value)}}>{choices.map(r=><option key={r.PROJECT_BUDGET_ID} value={String(r.PROJECT_BUDGET_ID)}>{r.BUDGET_NAME} · {r.BUDGET_CODE}</option>)}</select></label>}
 <p className="tx-meta">{[mode||tx?title:null,b.BUDGET_CODE,b.PROJECT_NAME,b.DEPARTMENT_NAME,b.ITEM_NAME,b.DISPLAY_STATUS?labelFor(b.DISPLAY_STATUS):null].filter(Boolean).join(" · ")}</p>
 {notice&&<p role="status">{notice}</p>}
 {!id?<p>현재 목록에 등록할 예산이 없습니다. 검색 조건을 확인하세요.</p>:!data?error?<ErrorState message={error} onRetry={()=>{fail("");refresh(v=>v+1)}}/>:<LoadingState/>:mode?<>
 {submitting&&balance}
 <p>{submitting?"신청 후 관리자의 승인이 필요합니다. 실제 지급 후 지급 완료로 처리하세요.":"수입 등록 후 실제 입금이 확인되면 입금 완료로 처리하세요."}</p>
 <EditForm key={id} embedded onBusy={lock} onClose={back} onSaved={result=>saved(submitting?"지출 신청을 접수했습니다. 승인 대기 중입니다.":"수입을 등록했습니다. 입금 대기 중입니다.",submitting?"EXP-"+result.expenseId:"INC-"+result.incomeId)}
 spec={{title:mode,method:"POST",path:submitting?"/expenses":"/incomes",fields:submitting?fields:incomeFields,extra:{projectBudgetId:Number(id),amount:Number(raw)}}}>
 <label>{submitting?"지출 금액":"수입 금액"} (원)<input required inputMode="numeric" pattern="[1-9][0-9,]*" value={raw?Number(raw).toLocaleString("ko-KR"):""} onChange={e=>{const n=e.target.value.replaceAll(",","");if(/^\d{0,13}$/.test(n))setRaw(n.replace(/^0+/,""))}}/></label>
 {submitting&&raw&&b.AVAILABLE_LIMIT!=null&&<p>신청 후 예상 가용액 <strong>{won(Number(b.AVAILABLE_LIMIT)-Number(raw))}</strong>{Number(raw)>Number(b.AVAILABLE_LIMIT)&&" · 승인 대기액을 포함한 한도 초과"}</p>}
 </EditForm></>:tx?<>
 <h3>{tx.TRANSACTION_DESCRIPTION} · {won(amount(tx))}</h3>
 <p>{tx.TRANSACTION_ID} · {dateText(tx.TRANSACTION_DATE)} · {tx.DETAIL_ITEM} · {tx.MANAGER_NAME} · {tx.APPROVAL_STATUS==="APPROVED"?"승인 완료 / ":""}{state(tx)}</p>
 <History budget={id} tx={tx}/>
 {error&&<p role="alert">{error}</p>}
 {action?<form className="form-stack" onSubmit={e=>{e.preventDefault();void process()}}>
 <strong>{tx.TRANSACTION_DESCRIPTION} {won(amount(tx))} 거래를 {action} 처리할까요?</strong>
 {action==="지급 완료"&&state(tx)==="지급 기록 없음"&&<p>이전 지급 기록이 없습니다. 실제 지급 여부를 먼저 확인하세요.</p>}
 {action==="반려"&&<label>반려 사유<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
 <footer><button disabled={busy} type="button" onClick={back}>취소</button><button className="primary" disabled={busy||action==="반려"&&!reason.trim()}>{action} 확인</button></footer></form>:
 <footer><button onClick={back}>목록으로</button>{actions.map(a=><button key={a} onClick={()=>confirm(a)}>{a}</button>)}</footer>}
 </>:<>
 {balance}
 <dl className="tx-grid cash"><Stat name="총 수입">{won(b.TOTAL_INCOME)}</Stat><Stat name="실제 지급">{won(b.ACTUAL_PAID)}</Stat><Stat name="실제 자금 잔액">{won(b.ACTUAL_CASH_BALANCE)}</Stat></dl>
 <div className="tx-head"><h3>거래 내역</h3>{can("EXPENSE_SUBMIT")&&<button className="primary" onClick={()=>{say("");change("지출 신청")}}>지출 신청</button>}{can("BUDGET_MANAGE")&&<button onClick={()=>{say("");change("수입 등록")}}>수입 등록</button>}</div>
 {rows.length?<DataTable<Row> rows={rows} caption="예산 거래 내역" rowKey={r=>String(r.TRANSACTION_ID)} columns={[
 {key:"date",header:"거래일",render:r=><>{dateText(r.TRANSACTION_DATE)}<small>{r.TRANSACTION_ID}</small></>},
 {key:"type",header:"구분",render:r=><>{expense(r)?"지출":"수입"}<small>{r.DETAIL_ITEM}</small></>},
 {key:"manager",header:"담당자",render:r=>r.MANAGER_NAME},
 {key:"description",header:"내용",render:r=>r.TRANSACTION_DESCRIPTION},
 {key:"income",header:"수입",align:"right",render:r=>expense(r)?"–":won(r.INCOME_AMOUNT)},
 {key:"expense",header:"지출",align:"right",render:r=>expense(r)?won(r.EXPENSE_AMOUNT):"–"},
 {key:"state",header:"처리 상태",render:r=><span className={waiting.includes(state(r))?"tx-wait":""}>{state(r)}{r.APPROVAL_STATUS==="APPROVED"&&<small>승인 완료</small>}</span>},
 {key:"detail",header:"상세",maxWidth:82,render:r=><button onClick={()=>{say("");select(r)}}>보기</button>}
 ]}/>:<p className="state">현재 조회 조건에 해당하는 거래가 없습니다.</p>}
 </>}
 </div></Modal>
}
