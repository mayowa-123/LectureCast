# LectureCast — Firebase Setup Guide

## Step 1: Firestore Security Rules
Go to Firebase Console → Firestore → Rules → paste this:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    match /users/{uid} {
      allow read:  if request.auth != null;
      allow write: if request.auth.uid == uid;
    }

    match /rooms/{roomId} {
      allow read:  if request.auth != null;
      allow create: if request.auth != null &&
                    request.resource.data.lecturerId == request.auth.uid;
      allow update: if request.auth != null &&
                    (resource.data.lecturerId == request.auth.uid);
      allow delete: if request.auth != null &&
                    resource.data.lecturerId == request.auth.uid;
    }

    match /attendance/{docId} {
      allow read:  if request.auth != null &&
                   (resource.data.studentId == request.auth.uid ||
                    resource.data.lecturerId == request.auth.uid);
      allow create: if request.auth != null &&
                    request.resource.data.studentId == request.auth.uid;
      allow update: if request.auth != null &&
                    resource.data.studentId == request.auth.uid;
    }

    match /analytics/{docId} {
      allow read, write: if request.auth != null &&
                          request.auth.uid == resource.data.lecturerId;
      allow create: if request.auth != null;
    }

    match /{path=**}/enrollments/{enrollmentId} {
      allow read: if request.auth != null && request.auth.uid == resource.data.studentId;
    }
  }
}
```

## Step 2: Realtime Database Rules
Go to Firebase Console → Realtime Database → Rules → paste this:

```json
{
  "rules": {
    "rooms": {
      "$roomId": {
        ".read":  "auth != null",
        ".write": "auth != null"
      }
    },
    "roomCodes": {
      ".read":  "auth != null",
      ".write": "auth != null"
    },
    "liveRooms": {
      ".read":  "auth != null",
      ".write": "auth != null"
    }
  }
}
```

## Step 3: Firestore Indexes
Go to Firestore → Indexes → add these composite indexes:

1. Collection: `rooms`
   - Fields: `lecturerId` ASC, `createdAt` DESC

2. Collection: `attendance`
   - Fields: `studentId` ASC, `joinedAt` DESC

3. Collection: `analytics`
   - Fields: `lecturerId` ASC, `date` DESC

## Step 4: Enable Auth Methods
Firebase Console → Authentication → Sign-in method:
- ✅ Email/Password — Enable
- ✅ Google — Enable (add your support email)

## Done!
Once all 4 steps are complete, the app is fully live.

    match /{path=**}/enrollments/{enrollmentId} {
      allow read: if request.auth != null && request.auth.uid == resource.data.studentId;
    }
