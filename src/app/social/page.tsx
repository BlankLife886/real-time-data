import { redirect } from "next/navigation";

/** 社交页已拆分为推特/微博/小红书/Telegram/链动小铺五个独立菜单 */
export default function SocialPage() {
  redirect("/twitter");
}
