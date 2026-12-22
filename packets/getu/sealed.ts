// The sealed fields of the GeTu packet (ADR 0020 decision 4), registered with the server's field registry (apps/api/src/sealed.ts, which checks them against crypto/vectors/v1/fields-map.json).
// `from` has the alias `t` and a uuid `t.id`; `plain` is the value to seal (SQL text or json, null when there is none); `fmt` turns it into the text the client seals (spec §5).
const ids = (v: string[]) => [...new Set(v)].sort();
const agg = (col: string) => `COALESCE((SELECT json_agg(a.${col}) FROM packet_getu_element_list_assignee a WHERE a.list_id = t.id AND a.${col} IS NOT NULL), '[]'::json)`;

export const sealedFields = [
  { field: "packet_getu_element_hint.body", from: "packet_getu_element_hint t", plain: "t.body", ct: "body_ct" },
  { field: "packet_getu_element_list.name", from: "packet_getu_element_list t", plain: "t.name", ct: "name_ct" },
  { field: "packet_getu_element_list_item.note", from: "packet_getu_element_list_item t", plain: "t.note", ct: "note_ct" },
  {
    field: "packet_getu_element_list.assignees", from: "packet_getu_element_list t", ct: "assignees_ct",
    plain: `CASE WHEN EXISTS (SELECT 1 FROM packet_getu_element_list_assignee a WHERE a.list_id = t.id) THEN json_build_object('groups', ${agg("group_id")}, 'people', ${agg("person_id")}) END`,
    fmt: (v: { groups: string[]; people: string[] }) => JSON.stringify({ groups: ids(v.groups), people: ids(v.people) }),
  },
];
