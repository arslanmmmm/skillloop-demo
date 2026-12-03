import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import FeedCard, { FeedSkeleton } from '../components/FeedCard.jsx'
import LoadMore from '../components/LoadMore.jsx'
import SubjectChips from '../components/SubjectChips.jsx'
import { useAppData } from '../hooks/useAppData.js'
import { feedSubject, saveFeedSubject } from '../lib/feedSubject.js'
import { usePagedExplanations } from '../hooks/usePagedExplanations.js'

export default function FeedPage() {
  const { userById } = useAppData()
  // The subject lives in the address (?subject=Math) so Back keeps the filter;
  // without one (e.g. the Feed tab) the last choice is used.
  const [params, setParams] = useSearchParams()
  const subject = feedSubject(params.get('subject'))
  const { items, isLoading, error, hasMore, loadingMore, loadMore } = usePagedExplanations({
    subject,
  })

  // Remember the subject on screen, however it got there (tap, link, Back).
  useEffect(() => {
    saveFeedSubject(subject)
  }, [subject])

  function changeSubject(next) {
    // Saved here too: "All" clears the address, and without this the remembered
    // subject would come straight back (React review, 3 Dec).
    saveFeedSubject(next)
    setParams(next === 'all' ? {} : { subject: next }, { replace: true })
  }

  // Writing from a filtered feed starts in that subject.
  const writeLink = subject === 'all' ? '/write' : `/write?subject=${encodeURIComponent(subject)}`

  return (
    <section className="feed-page">
      <div className="feed-head">
        <h2>Explanation board</h2>
        {/* Desktop: a big button by the title. Phones get the floating one below. */}
        <Link to={writeLink} className="primary link-btn write-cta">
          Write an explanation
        </Link>
      </div>
      <SubjectChips value={subject} onChange={changeSubject} />
      <p className="hint">
        Vote once if an explanation helped you. You cannot vote on your own
        post. Add a comment and a 1–5 clarity rating. Votes raise the author’s
        reputation in that subject, which sets their label: New, Trusted, or Top
        explainer.
      </p>
      {isLoading ? (
        <FeedSkeleton />
      ) : items.length === 0 && !error ? (
        <div className="empty empty-prompt">
          <p>
            {subject === 'all'
              ? 'No explanations yet. Explain something you know well and help a classmate.'
              : `No ${subject} explanations yet. Be the first to explain a ${subject} topic!`}
          </p>
          <Link to={writeLink} className="primary link-btn">
            Write an explanation
          </Link>
        </div>
      ) : (
        <div className="stack">
          {items.map((item) => (
            <FeedCard key={item.id} item={item} author={userById[item.authorId]} />
          ))}
        </div>
      )}
      {!isLoading && (
        <LoadMore hasMore={hasMore} loadingMore={loadingMore} error={error} onLoadMore={loadMore} />
      )}
      <Link to={writeLink} className="write-fab" aria-label="Write an explanation">
        <span aria-hidden="true">+</span> Write
      </Link>
    </section>
  )
}
