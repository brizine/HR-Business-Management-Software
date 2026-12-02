import { Linking } from "react-native";
import { API_URL, api } from "./api";

/** Opens a product's label on the phone (PDF or photo) through a link that works for 5 minutes. */
export async function openLabel(labelId: string) {
  const { path } = await api<{ path: string }>(`/product-labels/${labelId}/link`, { method: "POST" });
  await Linking.openURL(API_URL + path);
}
