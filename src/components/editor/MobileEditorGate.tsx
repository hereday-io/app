import { useState } from 'react';
import { Monitor, ArrowLeft, Mail, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CourseRequestForm from './CourseRequestForm';

interface MobileEditorGateProps {
  onBack: () => void;
  /** The full editor URL so the user can email it to themselves */
  editorUrl?: string;
  /** Authenticated user's email — used to pre-fill the mailto recipient */
  userEmail?: string;
  /**
   * The event being edited, when it has no course yet. We then offer to
   * build the map instead of only sending them to a computer.
   */
  needsCourse?: { eventId: string; eventName: string };
}

/**
 * Shown when the editor is opened on a small touch device. The editor's
 * dense sidebar and precision map interactions aren't usable on phones yet.
 * An organizer with no course yet can send it to us to build; one who has
 * already drawn a course is told to edit it on a computer.
 */
const MobileEditorGate = ({ onBack, editorUrl, userEmail, needsCourse }: MobileEditorGateProps) => {
  const [emailSent, setEmailSent] = useState(false);

  const handleEmailLink = () => {
    const subject = encodeURIComponent('Your Hereday editor link');
    const body = encodeURIComponent(`Open this on your laptop to continue editing:\n\n${editorUrl}`);
    const mailto = `mailto:${userEmail ?? ''}?subject=${subject}&body=${body}`;
    window.location.href = mailto;
    setEmailSent(true);
  };

  const emailLinkButton = editorUrl && (
    <Button
      variant={needsCourse ? 'outline' : 'default'}
      onClick={handleEmailLink}
      disabled={emailSent}
      className="h-11 gap-2"
    >
      {emailSent ? <Check className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
      {/* mailto only opens a draft — the user still has to hit Send */}
      {emailSent ? 'Draft opened — tap Send' : 'Email me this link'}
    </Button>
  );

  if (needsCourse) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
        <div
          className="mx-auto max-w-md px-5 pb-10"
          style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
        >
          <Button variant="ghost" onClick={onBack} className="-ml-3 mb-4 h-11 text-muted-foreground">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to dashboard
          </Button>
          <CourseRequestForm
            eventId={needsCourse.eventId}
            eventName={needsCourse.eventName}
            userEmail={userEmail}
          />
          <div className="mt-8 space-y-3 border-t border-border pt-6">
            <p className="text-sm text-muted-foreground">
              Rather draw it yourself? The map editor needs a laptop or desktop.
            </p>
            {emailLinkButton}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-background px-6 text-center">
      <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
        <Monitor className="h-8 w-8" />
      </div>
      <div className="space-y-2 max-w-sm">
        <h1 className="text-2xl font-display font-bold text-foreground">Open this on a computer</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          The route editor needs a mouse or trackpad. Open this link on a laptop
          or desktop and pick up right where you left off.
        </p>
      </div>
      {emailLinkButton}
      <p className="text-xs text-muted-foreground">
        Your published event works great on phones — editing is the only part that needs a bigger screen.
      </p>
      <Button variant="outline" onClick={onBack} className="mt-2">
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back to dashboard
      </Button>
    </div>
  );
};

export default MobileEditorGate;
