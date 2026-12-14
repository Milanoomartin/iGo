// ════════════════════════════════════════════════════════════════
//  iGo settings – fill these in after creating your Supabase project
//  (Supabase dashboard → Project Settings → API).
//  Leave them empty to run iGo in Demo mode (data stays in this browser).
//  The anon key is meant to be public; your data is protected by the RLS rules in supabase/schema.sql.
// ════════════════════════════════════════════════════════════════
export const IGO_CONFIG = {
  supabaseUrl: 'https://tvcjmygvxrwnithihypj.supabase.co',      // e.g. 'https://abcdefghijklmnop.supabase.co'
  supabaseAnonKey: 'sb_publishable__ZknwRArgZvjpMeVY3FtoQ_JRuyFND4',  // the long "anon public" key

  // Defaults for new apps
  bundlePrefix: 'com.scopely.',
  bundleBase: 'monopolygo',
  nameBase: 'Tycoon',
};
