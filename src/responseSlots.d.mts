import type {Paper} from './paperTypes'
import type {Reading} from './model'
export function expressionSlot(s:string):{left:string;prefix:string;conversion:boolean;unit:string;value:string;stem:string;empty:string}|undefined
export function normalizePromptSlot(s:string):string
export function splitResponse(s:string,student:string):{prompt:string;student:string}|undefined
export function moneyConversion(s:string):{value:string;unit:string;display:string}|undefined
export function rebuildPaper(p:Paper,readings?:Reading[]):Paper
