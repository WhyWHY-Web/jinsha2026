export const piiPattern=/(?<!\d)1[3-9]\d{9}(?!\d)|(?<![\dXx])\d{17}[\dXx](?![\dXx])|[\w.+-]+@[\w-]+\.[\w.-]+/u

export function piiHint(text:string){
  return piiPattern.test(text)?'检测到疑似手机号/身份证号/邮箱，请改用代号或脱敏后再保存/发送':''
}
