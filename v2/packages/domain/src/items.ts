export type ItemScope="permanent"|"seasonal"|"event";
export type SeasonTransferPolicy="never"|"convert"|"keep_permanent"|"expire";
export type ItemDefinition=Readonly<{code:string;scope:ItemScope;transferPolicy:SeasonTransferPolicy;eventStartsAt?:string;eventEndsAt?:string}>;
export function assertItemDefinition(item:ItemDefinition):void {
 if(!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(item.code)) throw new Error("invalid_item_code");
 if(item.scope==="permanent"&&item.transferPolicy!=="keep_permanent") throw new Error("permanent_item_must_remain_permanent");
 if(item.scope==="seasonal"&&item.transferPolicy==="keep_permanent") throw new Error("seasonal_item_requires_explicit_conversion");
 if(item.scope==="event"&&(!item.eventStartsAt||!item.eventEndsAt)) throw new Error("event_item_requires_window");
}