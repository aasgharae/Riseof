export type Profile={id:string;telegram_id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null;gold:string|number};
export type Player={id:string;first_name:string;last_name:string|null;username:string|null;photo_url:string|null};
export type Message={id:string;sender_id:string;recipient_id:string;body:string;created_at:string;read_at:string|null};
type Page<T>={players?:T[];messages?:T[];nextCursor:unknown};
export class Api {
 constructor(private base:string,private initData:string){}
 private async request<T>(path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(this.base+path,{...init,cache:"no-store",headers:{"content-type":"application/json","x-telegram-init-data":this.initData,...init.headers}});
  const body=await response.json() as T|{error:string};if(!response.ok)throw new Error("error" in body?body.error:"request_failed");return body as T;
 }
 me(){return this.request<Profile>("/api/v2/me")}
 join(worldSlug:string){return this.request<{gold_balance:string;gold_credited:string}>("/api/v2/seasons/join",{method:"POST",body:JSON.stringify({worldSlug})})}
 players(q="",before?:string){const p=new URLSearchParams({limit:"40"});if(q)p.set("q",q);if(before)p.set("before",before);return this.request<Page<Player>>("/api/v2/chat/players?"+p)}
 messages(peer:string,before?:{before:string;beforeId:string}){const p=new URLSearchParams({with:peer,limit:"40"});if(before){p.set("before",before.before);p.set("beforeId",before.beforeId)}return this.request<Page<Message>>("/api/v2/chat/messages?"+p)}
 send(recipientId:string,text:string){return this.request("/api/v2/chat/messages",{method:"POST",body:JSON.stringify({recipientId,text})})}
 markRead(senderId:string){return this.request<{updated:number}>("/api/v2/chat/read",{method:"POST",body:JSON.stringify({senderId})})}
}
