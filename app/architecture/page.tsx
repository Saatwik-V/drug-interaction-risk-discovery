import { redirect } from 'next/navigation';

// The architecture trace became the System page (live status, deployment proof, request trace).
export default function ArchitectureRedirect() {
  redirect('/system');
}
