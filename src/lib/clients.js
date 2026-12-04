import { supabase } from "./supabaseClient.js";

// Client switcher (migration 0022). Only a super admin gets any clients back; everyone else gets
// an empty list, and so does everybody until 0022 has been run, so the switcher just doesn't show.
export async function loadMyClients() {
  const { data, error } = await supabase.rpc("my_clients");
  if (error) return [];
  return data ?? [];
}

// Moves the signed-in super admin into another client, as an admin there.
export async function switchClient(clientId) {
  const { error } = await supabase.rpc("switch_client", { target: clientId });
  if (error) throw new Error(error.message);
}
