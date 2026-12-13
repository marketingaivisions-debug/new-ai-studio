import { NextRequest, NextResponse } from 'next/server';
import type { ConversationState } from '@/types/conversation';
import { sandboxManager } from '@/lib/sandbox/sandbox-manager';
import { ownerDenied, sandboxOwnerForRequest } from '@/lib/sandbox/owner';

// Each person has their own chat history (kept with their sandbox); nobody can read or reset someone else's.

function freshConversation(): ConversationState {
  return {
    conversationId: `conv-${Date.now()}`,
    startedAt: Date.now(),
    lastUpdated: Date.now(),
    context: {
      messages: [],
      edits: [],
      projectEvolution: { majorChanges: [] },
      userPreferences: {}
    }
  };
}

// GET: Retrieve current conversation state
export async function GET(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    const me = sandboxManager.person(who.owner);
    if (!me.conversationState) {
      return NextResponse.json({
        success: true,
        state: null,
        message: 'No active conversation'
      });
    }

    return NextResponse.json({
      success: true,
      state: me.conversationState
    });
  } catch (error) {
    console.error('[conversation-state] Error getting state:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}

// POST: Reset or update conversation state
export async function POST(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    const me = sandboxManager.person(who.owner);
    const { action, data } = await request.json();

    switch (action) {
      case 'reset':
        me.conversationState = freshConversation();

        console.log('[conversation-state] Reset conversation state');

        return NextResponse.json({
          success: true,
          message: 'Conversation state reset',
          state: me.conversationState
        });

      case 'clear-old': {
        // Clear old conversation data but keep recent context
        const conversation = me.conversationState;
        if (!conversation) {
          // Initialize conversation state if it doesn't exist
          me.conversationState = freshConversation();

          console.log('[conversation-state] Initialized new conversation state for clear-old');

          return NextResponse.json({
            success: true,
            message: 'New conversation state initialized',
            state: me.conversationState
          });
        }

        // Keep only recent data
        conversation.context.messages = conversation.context.messages.slice(-5);
        conversation.context.edits = conversation.context.edits.slice(-3);
        conversation.context.projectEvolution.majorChanges =
          conversation.context.projectEvolution.majorChanges.slice(-2);

        console.log('[conversation-state] Cleared old conversation data');

        return NextResponse.json({
          success: true,
          message: 'Old conversation data cleared',
          state: conversation
        });
      }

      case 'update': {
        const conversation = me.conversationState;
        if (!conversation) {
          return NextResponse.json({
            success: false,
            error: 'No active conversation to update'
          }, { status: 400 });
        }

        // Update specific fields if provided
        if (data) {
          if (data.currentTopic) {
            conversation.context.currentTopic = data.currentTopic;
          }
          if (data.userPreferences) {
            conversation.context.userPreferences = {
              ...conversation.context.userPreferences,
              ...data.userPreferences
            };
          }

          conversation.lastUpdated = Date.now();
        }

        return NextResponse.json({
          success: true,
          message: 'Conversation state updated',
          state: conversation
        });
      }

      default:
        return NextResponse.json({
          success: false,
          error: 'Invalid action. Use "reset" or "update"'
        }, { status: 400 });
    }
  } catch (error) {
    console.error('[conversation-state] Error:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}

// DELETE: Clear conversation state
export async function DELETE(request: NextRequest) {
  const who = await sandboxOwnerForRequest(request);
  if (!who.ok) return ownerDenied(who);

  try {
    sandboxManager.person(who.owner).conversationState = null;

    console.log('[conversation-state] Cleared conversation state');

    return NextResponse.json({
      success: true,
      message: 'Conversation state cleared'
    });
  } catch (error) {
    console.error('[conversation-state] Error clearing state:', error);
    return NextResponse.json({
      success: false,
      error: (error as Error).message
    }, { status: 500 });
  }
}
