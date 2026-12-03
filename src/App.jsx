import { useState, useRef } from 'react'
import './App.css'
import Auth from './components/Auth'
import Chat from './components/Chat'
import Cookies from 'universal-cookie';

import { signOut } from 'firebase/auth'
import { auth } from './firebase-config'
const cookies = new Cookies();



function App() {
  const [isAuth, setIsAuth] = useState(cookies.get("auth-token"));
  const [room, setRoom] = useState(null);

  const roomInputRef = useRef(null);

  const signUserOut = async () => {
    await signOut(auth);
    cookies.remove("auth-token");
    setIsAuth(false);
    setRoom(null);
  };

  if (!isAuth) {
    return (
      <div>
        <Auth setIsAuth={setIsAuth} />
      </div>
    )
  }


  const handleEnterRoom = (e) => {
    e.preventDefault();
    const enteredRoom = roomInputRef.current?.value?.trim();
    if (enteredRoom) {
      setRoom(enteredRoom);
    }
  };

  return (
    <>
      {room ? (
        <Chat
          room={room}
          onLeaveRoom={() => setRoom(null)}
          onSignOut={signUserOut}
        />
      ) : (
        <div className='min-h-screen w-full flex flex-col justify-center items-center p-6 relative'>
          <div className='absolute top-5 right-5'>
            <button
              className='bg-red-600 hover:bg-red-500 text-white px-4 py-2 rounded-full text-sm font-semibold transition shadow-md'
              onClick={signUserOut}
            >
              Sign Out
            </button>
          </div>

          <form onSubmit={handleEnterRoom} className='room text-white'>
            <label className='font-mono font-bold text-xl'>Enter Room Name :</label>
            <br />
            <input
              className='m-4 rounded-full text-black text-center p-2 border-none focus:outline-none caret-blue-700'
              ref={roomInputRef}
            />
            <br />
            <button
              type='submit'
              className='relative inline-flex items-center justify-center p-4 px-6 py-3 overflow-hidden font-medium text-indigo-100 transition duration-300 ease-out border-2 border-teal-500 rounded-full shadow-md group'
            >
              <span className='absolute inset-0 flex items-center justify-center w-full h-full text-white duration-300 -translate-x-full bg-teal-500 group-hover:translate-x-0 ease'>
                <svg className='w-6 h-6' fill='none' stroke='currentColor' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'>
                  <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='2' d='M14 5l7 7m0 0l-7 7m7-7H3'></path>
                </svg>
              </span>
              <span className='absolute flex items-center justify-center w-full h-full text-purple-100 transition-all duration-300 transform group-hover:translate-x-full ease'>
                Enter In Chat
              </span>
              <span className='relative invisible'>Enter In Chat</span>
            </button>
          </form>
        </div>
      )}
    </>
  )
}

export default App
