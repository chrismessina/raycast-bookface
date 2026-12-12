import type { SearchItem } from "../src/lib/types";

// Fake records shaped like `yc search --json` items (yc 0.0.32).
export const BF = "https://bookface.ycombinator.com";

export const userItem: SearchItem = {
  type: "user",
  path: `${BF}/user/101`,
  displayed_attributes: {
    id: 101,
    first_name: "Ada",
    last_name: "Example",
    avatar_thumb: null,
    banner_thumb: null,
    search_path: `${BF}/user/101`,
    current_industry: ["Unspecified"],
    current_location: "Springfield",
    all_positions: [
      { company_id: 201, company_name: "Acme", company_yc: true, company_batches: ["W20"], title: "CEO" },
      { company_id: 202, company_name: "Globex", company_yc: false, role: "Engineer", end_date: "2019-01-01" },
      { company_id: 201, company_name: "Acme", company_yc: false, role: "Advisor" },
      { company_name: "Side Project", company_yc: false },
    ],
  },
};

export const companyItem: SearchItem = {
  type: "yc_company",
  path: `${BF}/company/201`,
  displayed_attributes: {
    id: 201,
    name: "Acme",
    small_logo_thumb_url: "/company/thumb/missing.png",
    batches: ["W20"],
    one_liner: "Anvils, delivered",
    search_path: `${BF}/company/201`,
    long_description: null,
    industries: ["B2B", "Unspecified"],
    all_locations: "Springfield",
    active_founders: [
      { user_id: 101, first_name: "Ada", last_name: "Example", title: "CEO" },
      { first_name: "No", last_name: "Account" },
    ],
    inactive_founders: [],
    active_positions: [],
    inactive_positions: [],
    former_names: [],
    nonyc: false,
  },
};

const poster = (id: number, name: string) => ({
  id,
  name,
  model_type: "User",
  model_id: id,
  avatar_thumb: null,
  search_path: `${BF}/user/${id}`,
  company: false as const,
});

export const postItem: SearchItem = {
  type: "post",
  path: `${BF}/posts/301`,
  displayed_attributes: {
    id: 301,
    title: "Launch: Anvils",
    body: "We make anvils.",
    comment_count: 4,
    views_count: 1200,
    search_path: `${BF}/posts/301`,
    searchable_user: { ...poster(101, "Ada Example"), company: { id: 201, name: "Acme" } },
    top_comment: { id: 9, body: "Nice anvils.", user: poster(102, "Bo Sample") },
    created_at: "2026-01-01T00:00:00Z",
  },
};
