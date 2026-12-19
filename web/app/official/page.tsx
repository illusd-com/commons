import { redirect } from 'next/navigation';

export default function OfficialDirectoryRedirect() {
  redirect('/discover?people=official');
}
