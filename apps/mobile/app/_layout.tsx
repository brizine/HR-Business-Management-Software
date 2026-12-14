import * as Notifications from "expo-notifications";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import type { NotificationLink } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import { MenusProvider } from "@/lib/menus";
import { LocationRequired } from "@/lib/location";
import { usePhotoQueueRunner } from "@/lib/photo-queue";
import { useActionQueueRunner } from "@/lib/action-queue";
import { routeFor } from "@/lib/push";
import { UnreadProvider, useUnread } from "@/lib/unread";
import { TextsProvider } from "@/lib/texts";
import { EmailsProvider } from "@/lib/emails";
import { useAppUpdates } from "@/lib/updates";
import { markActive, useAppLockWatcher } from "@/lib/app-lock";
import { LockScreen } from "@/components/lock-screen";
import { ConfirmPrompt } from "@/components/confirm-prompt";

// The browser preview has no notifications (and the hook throws there).
const useLastNotificationResponse = Platform.OS === "web" ? () => null : Notifications.useLastNotificationResponse;

/** Opens the right screen when a notification is tapped, including from a cold start. */
function useNotificationTaps() {
  const { me } = useAuth();
  const { refresh } = useUnread();
  const router = useRouter();
  const response = useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!me || !response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = response.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const data = response.notification.request.content.data as { notificationId?: string; link?: NotificationLink };
    if (data.notificationId) api(`/notifications/${data.notificationId}/read`, { method: "POST" }).then(refresh, () => {});
    const route = routeFor(data.link);
    if (route) router.push(route as never);
  }, [me, response, router, refresh]);
}

function Gate() {
  const { me, ready, signOut } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  useNotificationTaps();
  // Truck tablets: lock while on the clock and left alone; sign out when nobody's on the clock.
  useAppLockWatcher(me?.user.id ?? null, (notice) => { signOut(notice); });

  useEffect(() => {
    if (!ready) return;
    const onLogin = segments[0] === "login";
    if (!me && !onLogin) router.replace("/login");
    else if (me && onLogin) router.replace("/");
  }, [me, ready, segments, router]);

  return (
    // Any touch counts as using the app, for the truck tablet's lock time.
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={() => { markActive(); return false; }}>
    <Stack screenOptions={{ headerBackTitle: "Back" }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
      <Stack.Screen name="route-sheet" options={{ title: "My Route Sheet" }} />
      <Stack.Screen name="clock" options={{ title: "Time Clock" }} />
      <Stack.Screen name="tasks" options={{ title: "Tasks" }} />
      <Stack.Screen name="pin" options={{ title: "Tablet PIN" }} />
      <Stack.Screen name="documents" options={{ title: "Documents" }} />
      <Stack.Screen name="labels" options={{ title: "Product Labels" }} />
      <Stack.Screen name="spray-mix-original" options={{ title: "Original Spray Mix Calculator" }} />
      <Stack.Screen name="property-photos/[id]" options={{ title: "Photos at This Property" }} />
      <Stack.Screen name="property/[id]" options={{ title: "Property" }} />
      <Stack.Screen name="new-lead" options={{ title: "New Lead" }} />
      <Stack.Screen name="measure/[id]" options={{ title: "Measure the Lawn" }} />
      <Stack.Screen name="wiki/index" options={{ title: "Company Wiki" }} />
      <Stack.Screen name="wiki/[id]" options={{ title: "" }} />
      <Stack.Screen name="scan" options={{ title: "Scan Equipment" }} />
      <Stack.Screen name="q/[code]" options={{ title: "Equipment" }} />
      <Stack.Screen name="availability" options={{ title: "My Availability" }} />
      <Stack.Screen name="my-info" options={{ title: "My Info" }} />
      <Stack.Screen name="reviews" options={{ title: "My Reviews" }} />
      <Stack.Screen name="attendance" options={{ title: "My Attendance" }} />
      <Stack.Screen name="training/index" options={{ title: "Training" }} />
      <Stack.Screen name="training/[id]" options={{ title: "Course" }} />
      <Stack.Screen name="training/lesson/[id]" options={{ title: "Lesson" }} />
      <Stack.Screen name="asset/[id]" options={{ title: "Asset" }} />
      <Stack.Screen name="texts/index" options={{ title: "Text Messages" }} />
      <Stack.Screen name="texts/[id]" options={{ title: "" }} />
      <Stack.Screen name="emails/index" options={{ title: "Emails" }} />
      <Stack.Screen name="emails/thread" options={{ title: "" }} />
      <Stack.Screen name="office/waitlist" options={{ title: "Waiting List" }} />
      <Stack.Screen name="office/close-out" options={{ title: "Close Out Day" }} />
      <Stack.Screen name="office/kpis" options={{ title: "KPI Cockpit" }} />
      <Stack.Screen name="inspect/[id]" options={{ title: "Inspection", presentation: "modal" }} />
    </Stack>
    <LockScreen />
    <ConfirmPrompt />
    </View>
  );
}

/** Sends photos and stop actions that were waiting for a signal, whichever screen is open. */
function PhotoQueueRunner() {
  const { me } = useAuth();
  usePhotoQueueRunner(!!me);
  useActionQueueRunner(me?.user.id);
  return null;
}

export default function RootLayout() {
  useAppUpdates();
  return (
    <AuthProvider>
      <MenusProvider>
        <UnreadProvider>
          <TextsProvider>
            <EmailsProvider>
              <StatusBar style="auto" />
              <Gate />
              <LocationRequired />
              <PhotoQueueRunner />
            </EmailsProvider>
          </TextsProvider>
        </UnreadProvider>
      </MenusProvider>
    </AuthProvider>
  );
}
