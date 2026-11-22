const reasons: Record<string,[string,string]> = {
  DIRECT_PEDIATRIC_TOPIC_STUDY:["Đúng chủ đề và đối tượng trẻ em","Direct pediatric topic study"],
  MANUAL_TOPIC_ATTESTED:["Người thêm đã xác nhận phù hợp topic","Topic relevance confirmed by submitter"],
  PEDIATRIC_POPULATION_UNCONFIRMED:["Chưa xác nhận đối tượng trẻ em","Pediatric population not confirmed"],
  DEMOGRAPHIC_VALUE_UNCONFIRMED:["Chưa xác nhận đúng nhóm tuổi/giới tính","Selected age or gender not confirmed"],
  DIRECT_DISEASE_FACTOR_RELATION_UNCONFIRMED:["Chưa đủ bằng chứng về quan hệ bệnh–yếu tố","Direct disease–factor relationship not confirmed"],
  ADULT_ONLY_POPULATION:["Nghiên cứu chỉ trên người lớn","Adults-only study"],
  KNOWN_WITHDRAWAL_OR_CONCERN:["Có thông tin rút bài hoặc cảnh báo","Known withdrawal or concern"],
  INVALID_PROVENANCE:["Nguồn gốc chưa hợp lệ","Invalid provenance"],
  STUDY_METADATA_MISSING:["Thiếu thông tin nghiên cứu","Study metadata missing"],
};
export function bibliographyReason(code: string | undefined, language: "vi"|"en") {
  return reasons[code || ""]?.[language==="vi"?0:1] || (language==="vi"?"Chưa xác nhận đủ điều kiện":"Eligibility not established");
}
export function bibliographyTime(value: unknown, language: "vi"|"en") {
  if(typeof value!=="string")return "—";
  const date=new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value)?value:value+"Z");
  return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en-GB",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"}).format(date):"—";
}
